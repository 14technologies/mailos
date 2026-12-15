import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domains } from "@/db/schema";
import { createDnsRecord, deleteDnsRecord, listDnsRecords, updateDnsRecordContent } from "@/lib/cloudflare-dns";
import { queryDns } from "@/lib/dns-query";
import { bimiRecordValue, dmarcAllowsBimi, enforcedDmarcRecord, parseDmarc } from "@/lib/domains/bimi";
import { isManualZone } from "@/lib/domains/provision";
import type { DomainRow } from "@/lib/domains/types";

/**
 * Sender logo (BIMI) for a domain: the logo and optional mark certificate live
 * in R2, the app serves them at public HTTPS addresses, and a TXT record at
 * `default._bimi.<domain>` points inboxes to them. No database columns are
 * needed: everything is derived from R2 and live DNS.
 */

const logoKey = (domainId: string) => `bimi/${domainId}/logo.svg`;
const certificateKey = (domainId: string) => `bimi/${domainId}/certificate.pem`;

export class SenderLogoManualDnsError extends Error {
	constructor() {
		super("DNS for this domain is managed manually");
		this.name = "SenderLogoManualDnsError";
	}
}

export function senderLogoUrls(origin: string, hostname: string) {
	const base = origin.replace(/\/+$/, "");
	return {
		logo: `${base}/bimi/${hostname}.svg`,
		certificate: `${base}/bimi/${hostname}.pem`,
	};
}

export type SenderLogoStatus = {
	logo: { uploaded: boolean; bytes: number | null; url: string };
	certificate: { uploaded: boolean; url: string };
	dmarc: { policy: "none" | "quarantine" | "reject" | null; pct: number; record: string | null; ok: boolean; checked: boolean };
	record: { name: string; value: string; found: string[]; published: boolean; checked: boolean };
	/** Cloudflare manages this domain's DNS, so MailOS can write the records. */
	managed: boolean;
	/** The app is reached over HTTPS, which inboxes require for the logo address. */
	https: boolean;
};

function unquote(value: string): string {
	// TXT values may come back quoted, or split into quoted 255-byte chunks.
	const chunks = value.match(/"((?:[^"\\]|\\.)*)"/g);
	return chunks ? chunks.map((chunk) => chunk.slice(1, -1)).join("") : value;
}

function normalizeRecord(value: string): string {
	return unquote(value).replace(/\s+/g, "").replace(/;+$/, "").toLowerCase();
}

async function lookup(name: string): Promise<{ values: string[]; checked: boolean }> {
	try {
		return { values: (await queryDns(name, "TXT")).map(unquote), checked: true };
	} catch {
		return { values: [], checked: false };
	}
}

export async function getSenderLogoStatus(env: CloudflareEnv, domain: DomainRow, origin: string): Promise<SenderLogoStatus> {
	const urls = senderLogoUrls(origin, domain.hostname);
	const [logo, certificate, dmarcLookup, bimiLookup] = await Promise.all([
		env.BUCKET.head(logoKey(domain.id)),
		env.BUCKET.head(certificateKey(domain.id)),
		lookup(`_dmarc.${domain.hostname}`),
		lookup(`default._bimi.${domain.hostname}`),
	]);
	const dmarcRecord = dmarcLookup.values.find((value) => /v=DMARC1/i.test(value)) ?? null;
	const dmarc = parseDmarc(dmarcRecord);
	const value = bimiRecordValue(urls.logo, certificate ? urls.certificate : null);
	const found = bimiLookup.values.filter((item) => /v=BIMI1/i.test(item));
	return {
		logo: { uploaded: !!logo, bytes: logo?.size ?? null, url: urls.logo },
		certificate: { uploaded: !!certificate, url: urls.certificate },
		dmarc: { policy: dmarc.policy, pct: dmarc.pct, record: dmarcRecord, ok: dmarcAllowsBimi(dmarc), checked: dmarcLookup.checked },
		record: {
			name: `default._bimi.${domain.hostname}`,
			value,
			found,
			published: found.some((item) => normalizeRecord(item) === normalizeRecord(value)),
			checked: bimiLookup.checked,
		},
		managed: !isManualZone(domain.zoneId),
		https: urls.logo.startsWith("https://"),
	};
}

export async function saveSenderLogo(env: CloudflareEnv, domainId: string, svg: string): Promise<void> {
	await env.BUCKET.put(logoKey(domainId), svg, { httpMetadata: { contentType: "image/svg+xml" } });
}

export async function saveSenderLogoCertificate(env: CloudflareEnv, domainId: string, pem: string): Promise<void> {
	await env.BUCKET.put(certificateKey(domainId), pem, { httpMetadata: { contentType: "application/pem-certificate-chain" } });
}

export async function deleteSenderLogo(env: CloudflareEnv, domainId: string): Promise<void> {
	await env.BUCKET.delete([logoKey(domainId), certificateKey(domainId)]);
}

export async function deleteSenderLogoCertificate(env: CloudflareEnv, domainId: string): Promise<void> {
	await env.BUCKET.delete(certificateKey(domainId));
}

/** Replaces any BIMI record at `default._bimi.<domain>` with one for this app's logo. */
export async function publishBimiRecord(env: CloudflareEnv, domain: DomainRow, origin: string): Promise<string> {
	if (isManualZone(domain.zoneId)) throw new SenderLogoManualDnsError();
	const urls = senderLogoUrls(origin, domain.hostname);
	const hasCertificate = !!(await env.BUCKET.head(certificateKey(domain.id)));
	const value = bimiRecordValue(urls.logo, hasCertificate ? urls.certificate : null);
	const name = `default._bimi.${domain.hostname}`;
	const existing = await listDnsRecords(env, domain.zoneId, { type: "TXT", name });
	const bimi = existing.filter((record) => /v=BIMI1/i.test(unquote(record.content ?? "")));
	const current = bimi.find((record) => normalizeRecord(record.content ?? "") === normalizeRecord(value));
	for (const record of bimi) {
		if (record !== current && record.id) await deleteDnsRecord(env, domain.zoneId, record.id);
	}
	if (!current) await createDnsRecord(env, domain.zoneId, { type: "TXT", name, content: value, ttl: 3600, comment: "MailOS sender logo" });
	return value;
}

/** Removes the BIMI record, so inboxes stop showing the logo. */
export async function removeBimiRecord(env: CloudflareEnv, domain: DomainRow): Promise<void> {
	if (isManualZone(domain.zoneId)) return;
	const name = `default._bimi.${domain.hostname}`;
	const existing = await listDnsRecords(env, domain.zoneId, { type: "TXT", name });
	for (const record of existing) {
		if (record.id && /v=BIMI1/i.test(unquote(record.content ?? ""))) await deleteDnsRecord(env, domain.zoneId, record.id);
	}
}

/**
 * Raises the domain's DMARC policy to quarantine for all mail (never lowering
 * reject), keeping its reporting tags. Returns the record now published.
 */
export async function enforceDmarcPolicy(env: CloudflareEnv, domain: DomainRow): Promise<string> {
	if (isManualZone(domain.zoneId)) throw new SenderLogoManualDnsError();
	const name = `_dmarc.${domain.hostname}`;
	const existing = await listDnsRecords(env, domain.zoneId, { type: "TXT", name });
	const record = existing.find((item) => /v=DMARC1/i.test(unquote(item.content ?? "")));
	const value = enforcedDmarcRecord(record ? unquote(record.content ?? "") : null);
	if (record?.id) {
		await updateDnsRecordContent(env, domain.zoneId, record.id, value);
	} else {
		await createDnsRecord(env, domain.zoneId, { type: "TXT", name, content: value, ttl: 3600 });
	}
	return value;
}

/** The stored logo or certificate for a public request, by sending domain. */
export async function getPublicSenderLogoFile(
	env: CloudflareEnv,
	hostname: string,
	kind: "logo" | "certificate",
): Promise<R2ObjectBody | null> {
	const [domain] = await getDb(env)
		.select({ id: domains.id })
		.from(domains)
		.where(eq(domains.hostname, hostname))
		.limit(1);
	if (!domain) return null;
	return env.BUCKET.get(kind === "logo" ? logoKey(domain.id) : certificateKey(domain.id));
}
