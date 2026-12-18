// Finds out whether a host really is a MailOS server, and where its OAuth endpoints are. Everything must be
// served from that host's own https origin, so a server cannot send the gateway (or a person) somewhere else.
import { isSafePublicHost } from "./hosts.ts";

export type Install = { host: string; origin: string; authorizeUrl: string; tokenUrl: string; registerUrl: string; scopes: string[] };
export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

async function getJson(fetchFn: FetchFn, url: string): Promise<Record<string, unknown> | null> {
	try {
		const response = await fetchFn(url, { headers: { Accept: "application/json", "User-Agent": "MailOS-Gateway/1.0" }, redirect: "manual", signal: AbortSignal.timeout(5000) });
		if (!response.ok) return null;
		const text = await response.text();
		if (text.length > 50_000) return null;
		const data = JSON.parse(text);
		return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

export async function discoverInstall(host: string, fetchFn: FetchFn = fetch): Promise<Install | null> {
	if (!isSafePublicHost(host)) return null;
	const origin = `https://${host}`;
	const resource = await getJson(fetchFn, `${origin}/.well-known/oauth-protected-resource`);
	if (!resource || resource.resource !== `${origin}/mcp`) return null;
	const servers = Array.isArray(resource.authorization_servers) ? resource.authorization_servers : [];
	if (!servers.includes(origin)) return null;
	const meta = await getJson(fetchFn, `${origin}/.well-known/oauth-authorization-server`);
	if (!meta || meta.issuer !== origin) return null;
	const own = (value: unknown): string | null => (typeof value === "string" && value.startsWith(`${origin}/`) && value.length < 500 ? value : null);
	const authorizeUrl = own(meta.authorization_endpoint);
	const tokenUrl = own(meta.token_endpoint);
	const registerUrl = own(meta.registration_endpoint);
	const methods = Array.isArray(meta.code_challenge_methods_supported) ? meta.code_challenge_methods_supported : [];
	if (!authorizeUrl || !tokenUrl || !registerUrl || !methods.includes("S256")) return null;
	const scopes = Array.isArray(meta.scopes_supported) ? meta.scopes_supported.filter((scope): scope is string => typeof scope === "string") : [];
	return { host, origin, authorizeUrl, tokenUrl, registerUrl, scopes };
}
