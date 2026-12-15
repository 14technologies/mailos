import { eq, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { domains, mailboxes } from "@/db/schema";
import { createDnsRecord, listDnsRecords, updateDnsRecordContent } from "@/lib/cloudflare-dns";
import { isManualZone } from "@/lib/domains/provision";
import { getOverflowSettings, hasKeys, saveOverflowSettings, type OverflowProvider, type SendingOverflowSettings } from "@/lib/email/overflow";
import type { OverflowProviderId } from "@/lib/email/overflow-senders";

/**
 * Turns a pasted Mailjet or Brevo key into a working sender: registers each MailOS sending domain
 * with the service, publishes the DNS records it asks for in the domain's Cloudflare zone, and asks
 * the service to check them. Run on save and again from "Check again"; every step is safe to repeat.
 */

export type DnsRecordToAdd = { type: "TXT" | "CNAME"; name: string; value: string };

export type DomainSetupStatus = {
	domain: string;
	/** The service accepts mail from this domain. */
	ready: boolean;
	/** MailOS wrote the records itself; false for a domain whose DNS is not on Cloudflare. */
	dnsManaged: boolean;
	/** Records still to add by hand (manual DNS only). */
	records: DnsRecordToAdd[];
	error?: string;
};

type Domain = { id: string; hostname: string; zoneId: string };

const MAILJET = "https://api.mailjet.com/v3/REST";
const BREVO = "https://api.brevo.com/v3";

function fqdn(host: string, domain: string): string {
	const name = host.trim().replace(/\.$/, "");
	if (!name || name === "@") return domain;
	return name === domain || name.endsWith(`.${domain}`) ? name : `${name}.${domain}`;
}

const unquote = (value: string) => value.trim().replace(/^"|"$/g, "").replace(/"\s*"/g, "");

/** Adds `include:` terms to an SPF record, before its final `all`, without repeating any. */
export function mergeSpf(current: string | null, includes: string[]): string {
	const base = current && /^v=spf1\b/i.test(unquote(current)) ? unquote(current) : "v=spf1 ~all";
	const terms = base.split(/\s+/).filter(Boolean);
	const missing = includes.filter((include) => !terms.some((term) => term.toLowerCase() === `include:${include}`.toLowerCase()));
	if (!missing.length) return base;
	const allIndex = terms.findIndex((term) => /^[-~?+]?all$/i.test(term));
	const at = allIndex === -1 ? terms.length : allIndex;
	terms.splice(at, 0, ...missing.map((include) => `include:${include}`));
	if (allIndex === -1) terms.push("~all");
	return terms.join(" ");
}

/** Pulls the `include:` hosts out of a service's suggested SPF value. */
export function spfIncludes(value: string): string[] {
	return [...unquote(value).matchAll(/include:([^\s]+)/gi)].map((match) => match[1]);
}

/** Publishes TXT and CNAME records, skipping any already there; the root SPF is merged, never duplicated. */
async function publish(env: CloudflareEnv, domain: Domain, records: DnsRecordToAdd[], spf: string[]): Promise<void> {
	for (const record of records) {
		const existing = await listDnsRecords(env, domain.zoneId, { type: record.type, name: record.name });
		if (existing.some((item) => unquote(item.content ?? "").toLowerCase() === unquote(record.value).toLowerCase())) continue;
		// One DMARC policy per domain: keep the one the domain already has.
		if (record.name.startsWith("_dmarc.") && existing.some((item) => /v=dmarc1/i.test(item.content ?? ""))) continue;
		await createDnsRecord(env, domain.zoneId, { type: record.type, name: record.name, content: record.value, ttl: 3600, ...(record.type === "CNAME" ? { proxied: false } : {}) });
	}
	if (spf.length) {
		const txt = await listDnsRecords(env, domain.zoneId, { type: "TXT", name: domain.hostname });
		const current = txt.find((item) => /^"?v=spf1\b/i.test(item.content ?? ""));
		const merged = mergeSpf(current?.content ?? null, spf);
		if (current?.id) {
			if (merged !== unquote(current.content ?? "")) await updateDnsRecordContent(env, domain.zoneId, current.id, merged);
		} else {
			await createDnsRecord(env, domain.zoneId, { type: "TXT", name: domain.hostname, content: merged, ttl: 3600 });
		}
	}
}

async function api<T>(url: string, init: RequestInit & { headers: Record<string, string> }): Promise<{ status: number; body: T | null }> {
	const response = await fetch(url, { ...init, headers: { Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers } });
	return { status: response.status, body: (await response.json().catch(() => null)) as T | null };
}

/* ---------------------------------- Brevo ---------------------------------- */

type BrevoRecord = { host_name?: string; type?: string; value?: string; status?: boolean };
type BrevoDomain = { domain?: string; domain_name?: string; verified?: boolean; authenticated?: boolean; dns_records?: Record<string, BrevoRecord>; message?: string; code?: string };

async function setUpBrevo(env: CloudflareEnv, apiKey: string, domain: Domain, senders: { email: string; name: string }[]): Promise<DomainSetupStatus> {
	const headers = { "api-key": apiKey };
	const path = `${BREVO}/senders/domains/${encodeURIComponent(domain.hostname)}`;
	let found = await api<BrevoDomain>(path, { headers });
	if (found.status === 404 || (found.status === 400 && !found.body?.dns_records)) {
		const created = await api<BrevoDomain>(`${BREVO}/senders/domains`, { method: "POST", headers, body: JSON.stringify({ name: domain.hostname }) });
		if (created.status >= 400) throw new Error(created.body?.message ?? `Brevo could not add ${domain.hostname}`);
		found = await api<BrevoDomain>(path, { headers });
	}
	if (found.status >= 400 || !found.body) throw new Error(found.body?.message ?? `Brevo could not read ${domain.hostname}`);
	const records: DnsRecordToAdd[] = Object.values(found.body.dns_records ?? {})
		.filter((record): record is Required<Pick<BrevoRecord, "host_name" | "value">> & BrevoRecord => !!record?.value && !!record.host_name)
		.map((record) => ({ type: record.type?.toUpperCase() === "CNAME" ? "CNAME" : "TXT", name: fqdn(record.host_name, domain.hostname), value: unquote(record.value) }));
	const managed = !isManualZone(domain.zoneId);
	if (managed && !found.body.authenticated) await publish(env, domain, records, []);
	let ready = !!found.body.authenticated;
	if (!ready) {
		await api(`${path}/authenticate`, { method: "PUT", headers });
		const after = await api<BrevoDomain>(path, { headers });
		ready = !!after.body?.authenticated;
	}
	// Brevo sends only from known senders; on an authenticated domain they need no confirmation email.
	if (ready) {
		for (const sender of senders) {
			await api(`${BREVO}/senders`, { method: "POST", headers, body: JSON.stringify(sender) }).catch(() => undefined);
		}
	}
	return { domain: domain.hostname, ready, dnsManaged: managed, records: managed ? [] : records };
}

/* --------------------------------- Mailjet --------------------------------- */

type MailjetDns = { ID?: number; Domain?: string; DKIMRecordName?: string; DKIMRecordValue?: string; DKIMStatus?: string; SPFRecordValue?: string; SPFStatus?: string; OwnerShipToken?: string; OwnerShipTokenRecordName?: string };
type MailjetSender = { ID?: number; Email?: string; Status?: string };
type MailjetList<T> = { Data?: T[]; ErrorMessage?: string };

async function setUpMailjet(env: CloudflareEnv, keys: { apiKey: string; secretKey: string }, domain: Domain): Promise<DomainSetupStatus> {
	const headers = { Authorization: `Basic ${btoa(`${keys.apiKey}:${keys.secretKey}`)}` };
	const wildcard = `*@${domain.hostname}`;
	const listed = await api<MailjetList<MailjetSender>>(`${MAILJET}/sender?Email=${encodeURIComponent(wildcard)}&ShowDeleted=false`, { headers });
	let sender = listed.body?.Data?.find((item) => item.Email?.toLowerCase() === wildcard);
	if (!sender) {
		const created = await api<MailjetList<MailjetSender>>(`${MAILJET}/sender`, { method: "POST", headers, body: JSON.stringify({ Email: wildcard, Name: domain.hostname, EmailType: "transactional" }) });
		if (created.status >= 400) throw new Error(created.body?.ErrorMessage ?? `Mailjet could not add ${domain.hostname}`);
		sender = created.body?.Data?.[0];
	}
	const dnsList = await api<MailjetList<MailjetDns>>(`${MAILJET}/dns?Limit=1000`, { headers });
	const dns = dnsList.body?.Data?.find((item) => item.Domain?.toLowerCase() === domain.hostname);
	if (!dns?.ID) throw new Error(`Mailjet did not return DNS settings for ${domain.hostname}`);
	const records: DnsRecordToAdd[] = [];
	if (dns.OwnerShipTokenRecordName && dns.OwnerShipToken) records.push({ type: "TXT", name: fqdn(dns.OwnerShipTokenRecordName, domain.hostname), value: dns.OwnerShipToken });
	if (dns.DKIMRecordName && dns.DKIMRecordValue) records.push({ type: "TXT", name: fqdn(dns.DKIMRecordName, domain.hostname), value: unquote(dns.DKIMRecordValue) });
	const spf = spfIncludes(dns.SPFRecordValue ?? "v=spf1 include:spf.mailjet.com ?all");
	const managed = !isManualZone(domain.zoneId);
	const alreadyOk = dns.DKIMStatus === "OK" && dns.SPFStatus === "OK" && sender?.Status === "Active";
	if (managed && !alreadyOk) await publish(env, domain, records, spf);
	let ready = alreadyOk;
	if (!ready) {
		const check = await api<MailjetList<{ DKIMStatus?: string; SPFStatus?: string }>>(`${MAILJET}/dns/${dns.ID}/check`, { method: "POST", headers });
		if (sender?.ID && sender.Status !== "Active") await api(`${MAILJET}/sender/${sender.ID}/validate`, { method: "POST", headers });
		const refreshed = await api<MailjetList<MailjetSender>>(`${MAILJET}/sender?Email=${encodeURIComponent(wildcard)}`, { headers });
		const active = refreshed.body?.Data?.some((item) => item.Email?.toLowerCase() === wildcard && item.Status === "Active");
		ready = !!active && check.body?.Data?.[0]?.DKIMStatus === "OK";
	}
	const manualRecords = managed ? [] : [...records, { type: "TXT" as const, name: domain.hostname, value: mergeSpf(null, spf) }];
	return { domain: domain.hostname, ready, dnsManaged: managed, records: manualRecords };
}

/* ---------------------------------- Both ----------------------------------- */

/** The domains MailOS sends from, with the mailboxes on each (Brevo wants each sender address). */
async function sendingDomains(env: CloudflareEnv): Promise<{ domain: Domain; senders: { email: string; name: string }[] }[]> {
	const db = getDb(env);
	const rows = await db.select({ id: domains.id, hostname: domains.hostname, zoneId: domains.zoneId }).from(domains).where(ne(domains.sendingProvider, "none"));
	const result: { domain: Domain; senders: { email: string; name: string }[] }[] = [];
	for (const row of rows) {
		const boxes = await db.select({ localPart: mailboxes.localPart, name: mailboxes.displayName }).from(mailboxes).where(eq(mailboxes.domainId, row.id));
		result.push({
			domain: { id: row.id, hostname: row.hostname.toLowerCase(), zoneId: row.zoneId },
			senders: boxes.map((box) => ({ email: `${box.localPart}@${row.hostname.toLowerCase()}`, name: box.name?.trim() || box.localPart })),
		});
	}
	return result;
}

export async function setUpOverflowDomains(env: CloudflareEnv, provider: OverflowProvider): Promise<DomainSetupStatus[]> {
	const statuses: DomainSetupStatus[] = [];
	for (const { domain, senders } of await sendingDomains(env)) {
		try {
			statuses.push(provider.id === "mailjet"
				? await setUpMailjet(env, { apiKey: provider.apiKey, secretKey: provider.secretKey ?? "" }, domain)
				: await setUpBrevo(env, provider.apiKey, domain, senders));
		} catch (error) {
			statuses.push({ domain: domain.hostname, ready: false, dnsManaged: !isManualZone(domain.zoneId), records: [], error: error instanceof Error ? error.message : "Setup failed" });
		}
	}
	return statuses;
}

/** Sets up the given services (all with keys when none are named) and saves what each one reported. */
export async function runOverflowSetup(env: CloudflareEnv, ids?: OverflowProviderId[], now = new Date()): Promise<SendingOverflowSettings> {
	const settings = await getOverflowSettings(env);
	let changed = false;
	for (const provider of settings.providers) {
		if (!hasKeys(provider) || (ids && !ids.includes(provider.id))) continue;
		const domains = await setUpOverflowDomains(env, provider);
		provider.setup = { startedAt: provider.setup?.startedAt ?? now.toISOString(), checkedAt: now.toISOString(), domains };
		changed = true;
	}
	// Saved again from a fresh read so a concurrent save of keys or limits is not undone.
	if (changed) {
		const latest = await getOverflowSettings(env);
		for (const provider of latest.providers) {
			const done = settings.providers.find((p) => p.id === provider.id);
			if (done?.setup && done.apiKey === provider.apiKey) provider.setup = done.setup;
		}
		await saveOverflowSettings(env, latest);
		return latest;
	}
	return settings;
}

const RECHECK_EVERY_MS = 15 * 60_000;
const RECHECK_FOR_MS = 3 * 24 * 3_600_000;

/**
 * Cron: DNS changes take minutes to hours to reach the services, so a service still waiting on a
 * domain is checked again every 15 minutes for three days after its key was saved.
 */
export async function recheckOverflowSetup(env: CloudflareEnv, now: Date): Promise<void> {
	const settings = await getOverflowSettings(env);
	const due = settings.providers.filter((provider) => {
		const setup = provider.setup;
		if (!provider.enabled || !hasKeys(provider) || !setup) return false;
		if (setup.domains.every((d) => d.ready)) return false;
		return now.getTime() - Date.parse(setup.checkedAt) >= RECHECK_EVERY_MS && now.getTime() - Date.parse(setup.startedAt) <= RECHECK_FOR_MS;
	});
	if (due.length) await runOverflowSetup(env, due.map((p) => p.id), now);
}
