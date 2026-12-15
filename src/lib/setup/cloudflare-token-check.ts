/**
 * Checks a pasted Cloudflare API token by reading (never writing) what MailOS will later change.
 * Each check names the permission in the words the Cloudflare dashboard uses, so an owner can
 * fix a missing one without reading any documentation.
 */

const API = "https://api.cloudflare.com/client/v4";

export type TokenPermissionCheck = {
	key: "zones" | "dns" | "routingRules" | "routingAddresses" | "workers";
	/** The permission as the dashboard names it, e.g. "Zone → DNS → Edit". */
	permission: string;
	ok: boolean;
	/** Needed to receive mail at all; the others only limit what MailOS can set up for you. */
	required: boolean;
};

export type CloudflareTokenCheckResult = {
	usable: boolean;
	error?: string;
	zones: string[];
	checks: TokenPermissionCheck[];
};

type CfEnvelope<T> = { success?: boolean; result?: T };

async function cf<T>(token: string, path: string): Promise<{ ok: boolean; result: T | null }> {
	try {
		const response = await fetch(`${API}${path}`, {
			headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
			signal: AbortSignal.timeout(10_000),
		});
		const body = (await response.json().catch(() => null)) as CfEnvelope<T> | null;
		return { ok: response.ok && body?.success === true, result: body?.result ?? null };
	} catch {
		return { ok: false, result: null };
	}
}

export async function checkCloudflareToken(token: string): Promise<CloudflareTokenCheckResult> {
	const zonesResponse = await cf<{ id: string; name: string; account?: { id: string } }[]>(token, "/zones?per_page=50");
	if (!zonesResponse.ok) {
		const verify = await cf<{ status?: string }>(token, "/user/tokens/verify");
		const error = verify.ok && verify.result?.status === "active"
			? "The token works but cannot see your domains. Add Zone → Zone → Read for All zones."
			: "Cloudflare did not accept this token. Copy it again from the page Cloudflare showed after you created it.";
		return { usable: false, error, zones: [], checks: [] };
	}
	const zones = zonesResponse.result ?? [];
	if (zones.length === 0) {
		return {
			usable: false,
			error: "This Cloudflare account has no domains yet. Add your domain to Cloudflare first (Add a domain on the Cloudflare home page), then try again.",
			zones: [],
			checks: [],
		};
	}

	const zone = zones[0];
	const accountId = zone.account?.id ?? "";
	const [dns, rules, addresses, workers] = await Promise.all([
		cf(token, `/zones/${zone.id}/dns_records?per_page=1`),
		cf(token, `/zones/${zone.id}/email/routing/rules?per_page=1`),
		accountId ? cf(token, `/accounts/${accountId}/email/routing/addresses?per_page=1`) : Promise.resolve({ ok: false, result: null }),
		accountId ? cf(token, `/accounts/${accountId}/workers/scripts`) : Promise.resolve({ ok: false, result: null }),
	]);

	const checks: TokenPermissionCheck[] = [
		{ key: "zones", permission: "Zone → Zone → Read", ok: true, required: true },
		{ key: "dns", permission: "Zone → DNS → Edit", ok: dns.ok, required: true },
		{ key: "routingRules", permission: "Zone → Email Routing Rules → Edit", ok: rules.ok, required: true },
		{ key: "routingAddresses", permission: "Account → Email Routing Addresses → Edit", ok: addresses.ok, required: false },
		{ key: "workers", permission: "Account → Workers Scripts → Edit (for mail.yourdomain sign-in)", ok: workers.ok, required: false },
	];
	const missing = checks.filter((check) => check.required && !check.ok);
	return {
		usable: missing.length === 0,
		error: missing.length ? `Edit the token in Cloudflare and add: ${missing.map((check) => check.permission).join(", ")}.` : undefined,
		zones: zones.map((item) => item.name),
		checks,
	};
}

/**
 * Opens Cloudflare's "Create token" page with MailOS's permissions already ticked. Cloudflare only
 * documents short keys for some groups; the rest are listed for the owner by the check above.
 * https://developers.cloudflare.com/fundamentals/api/how-to/account-owned-token-template/
 */
export function cloudflareTokenTemplateUrl(): string {
	const permissions = [
		{ key: "zone", type: "read" },
		{ key: "dns", type: "edit" },
		{ key: "zone_settings", type: "edit" },
		{ key: "email_routing_rules", type: "edit" },
		{ key: "email_routing_addresses", type: "edit" },
		{ key: "email_sending", type: "edit" },
		{ key: "workers_routes", type: "edit" },
		{ key: "workers_scripts", type: "edit" },
		{ key: "account_settings", type: "read" },
	];
	const query = new URLSearchParams({
		permissionGroupKeys: JSON.stringify(permissions),
		accountId: "*",
		zoneId: "all",
		name: "MailOS",
	});
	return `https://dash.cloudflare.com/profile/api-tokens?${query.toString()}`;
}
