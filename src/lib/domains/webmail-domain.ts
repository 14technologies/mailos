import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domains } from "@/db/schema";
import { cfRequest } from "@/lib/cloudflare-api";
import { CloudflareApiError } from "@/lib/cloudflare-api-error";
import { getEmailWorkerName } from "@/lib/cloudflare-api-utils";
import { hasCloudflareCredentials, isNodeRuntime } from "@/lib/runtime";
import { isManualZone } from "@/lib/domains/provision";

/**
 * Webmail address: each connected domain gets `mail.<domain>` as a Cloudflare Workers
 * Custom Domain pointing at this MailOS Worker, so people sign in at an address they
 * recognise instead of `*.workers.dev`. Cloudflare creates the DNS record and certificate.
 * No database state: the status is read live from Cloudflare.
 */

export type WebmailDomainStatus =
	| "active" // mail.<domain> serves this MailOS Worker
	| "missing" // not set up yet
	| "taken" // the hostname serves another Worker, or a DNS record is in the way
	| "needs_permission" // CF_TOKEN lacks Workers Routes / Workers Scripts edit
	| "unsupported" // Docker/Node install, manual DNS, or no Cloudflare credentials
	| "error";

export type WebmailDomainResult = {
	hostname: string;
	url: string;
	status: WebmailDomainStatus;
	message?: string;
};

type WorkerDomain = { id: string; hostname: string; service: string; zone_id: string; environment?: string };

export function webmailHostname(domainHostname: string): string {
	return `mail.${domainHostname.toLowerCase().trim().replace(/^mail\./, "")}`;
}

function result(hostname: string, status: WebmailDomainStatus, message?: string): WebmailDomainResult {
	return { hostname, url: `https://${hostname}`, status, ...(message ? { message } : {}) };
}

export function canManageWebmailDomain(env: CloudflareEnv, zoneId: string | null | undefined): boolean {
	return !isNodeRuntime(env) && hasCloudflareCredentials(env) && !!zoneId && !isManualZone(zoneId);
}

async function accountIdForZone(env: CloudflareEnv, zoneId: string): Promise<string> {
	const zone = await cfRequest<{ id: string; account?: { id?: string } }>(env, `/zones/${zoneId}`);
	const accountId = zone.account?.id;
	if (!accountId) throw new Error("Cloudflare did not return the zone's account.");
	return accountId;
}

function describeError(hostname: string, error: unknown): WebmailDomainResult {
	if (error instanceof CloudflareApiError) {
		const text = `${error.message} ${error.errors.map((item) => `${item.code ?? ""} ${item.message ?? ""}`).join(" ")}`;
		if (error.status === 401 || error.status === 403 || /authenticat|permission|not authorized|unauthorized/i.test(text)) {
			return result(hostname, "needs_permission", "Add Zone → Workers Routes: Edit and Account → Workers Scripts: Edit to CF_TOKEN, then try again.");
		}
		if (/cname|dns record|already exists|conflict|in use/i.test(text) || error.status === 409) {
			return result(hostname, "taken", `${hostname} already has a DNS record or belongs to another app. Remove that record in Cloudflare DNS, then try again.`);
		}
		return result(hostname, "error", error.message);
	}
	return result(hostname, "error", error instanceof Error ? error.message : "Could not reach Cloudflare.");
}

async function findWorkerDomain(env: CloudflareEnv, accountId: string, zoneId: string, hostname: string): Promise<WorkerDomain | null> {
	const domains = await cfRequest<WorkerDomain[]>(
		env,
		`/accounts/${accountId}/workers/domains?zone_id=${encodeURIComponent(zoneId)}&hostname=${encodeURIComponent(hostname)}`,
	);
	return domains.find((domain) => domain.hostname.toLowerCase() === hostname) ?? null;
}

export async function getWebmailDomainStatus(env: CloudflareEnv, zoneId: string | null | undefined, domainHostname: string): Promise<WebmailDomainResult> {
	const hostname = webmailHostname(domainHostname);
	if (!canManageWebmailDomain(env, zoneId)) return result(hostname, "unsupported");
	try {
		const accountId = await accountIdForZone(env, zoneId!);
		const existing = await findWorkerDomain(env, accountId, zoneId!, hostname);
		if (!existing) return result(hostname, "missing");
		return existing.service === getEmailWorkerName()
			? result(hostname, "active")
			: result(hostname, "taken", `${hostname} is attached to the Worker "${existing.service}".`);
	} catch (error) {
		return describeError(hostname, error);
	}
}

/** Attach `mail.<domain>` to this Worker. Never throws: mail setup must not fail because of it. */
export async function ensureWebmailDomain(env: CloudflareEnv, zoneId: string | null | undefined, domainHostname: string): Promise<WebmailDomainResult> {
	const hostname = webmailHostname(domainHostname);
	if (!canManageWebmailDomain(env, zoneId)) return result(hostname, "unsupported");
	try {
		const accountId = await accountIdForZone(env, zoneId!);
		const existing = await findWorkerDomain(env, accountId, zoneId!, hostname);
		const service = getEmailWorkerName();
		if (existing) {
			return existing.service === service
				? result(hostname, "active")
				: result(hostname, "taken", `${hostname} is attached to the Worker "${existing.service}".`);
		}
		await cfRequest<WorkerDomain>(env, `/accounts/${accountId}/workers/domains`, {
			method: "PUT",
			body: JSON.stringify({ hostname, service, zone_id: zoneId, environment: "production" }),
		});
		return result(hostname, "active");
	} catch (error) {
		return describeError(hostname, error);
	}
}

/**
 * For the sign-in page when it is opened on the Worker's own `*.workers.dev` address: the
 * live `mail.<first domain>` URL to send people to instead, or null.
 */
export async function findPrimaryWebmailUrl(env: CloudflareEnv, requestHost: string | null): Promise<string | null> {
	if (!requestHost || !/\.workers\.dev(?::\d+)?$/i.test(requestHost)) return null;
	try {
		const [primary] = await getDb(env)
			.select({ hostname: domains.hostname, zoneId: domains.zoneId })
			.from(domains)
			.where(eq(domains.status, "active"))
			.orderBy(asc(domains.createdAt))
			.limit(1);
		if (!primary) return null;
		const status = await getWebmailDomainStatus(env, primary.zoneId, primary.hostname);
		return status.status === "active" ? status.url : null;
	} catch {
		return null;
	}
}
