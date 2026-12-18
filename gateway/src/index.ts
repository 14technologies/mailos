// mcp.14technologies.com: one address for connecting Claude, ChatGPT and other AI apps to a MailOS server.
//
// An AI app signs in here (OAuth 2.1, PKCE, dynamic client registration). The person types their own MailOS
// address, is sent to that MailOS to sign in and choose what to allow, and comes back. After that the gateway
// passes the app's MCP requests on to that MailOS with the person's own MailOS access token. The token is
// stored encrypted; no email or calendar content is stored or logged here.
import { iconResponse } from "./icon.ts";
import { discoverInstall, type FetchFn } from "./discovery.ts";
import { mailosHostCandidates } from "./hosts.ts";
import { DEFAULT_LICENSE_PUBLIC_KEY, verifyLicenseProof } from "./license.ts";
import { connectPage, homePage, messagePage, PAGE_HEADERS } from "./pages.ts";
import { bytesToBase64Url, decryptSecret, encryptSecret, escapeHtml, isAllowedRedirectUri, pkceMatches, randomToken, sha256Base64Url } from "./util.ts";

export interface KV {
	get(key: string): Promise<string | null>;
	put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
	delete(key: string): Promise<void>;
}
export interface Env {
	GATEWAY_KV: KV;
	/** 32 random bytes, base64: encrypts stored MailOS access tokens. A Worker secret. */
	GATEWAY_ENC_KEY: string;
	/** "false" lets any MailOS server connect; anything else requires an active MailOS Pro or Team license. */
	REQUIRE_LICENSE?: string;
	LICENSE_PUBLIC_KEY?: string;
	/** Public address of the gateway; defaults to the request's own origin. */
	PUBLIC_URL?: string;
}

const CLIENT_PREFIX = "gw.";
const PENDING_TTL = 900;
const CODE_TTL = 300;
const TOKEN_TTL = 180 * 24 * 3600;
const LICENSE_RECHECK_MS = 24 * 3600 * 1000;
const MAX_BODY_BYTES = 30 * 1024 * 1024;
const SCOPES = ["mcp:read", "mcp:draft", "mcp:organize", "mcp:request-send", "mcp:calendar-read", "mcp:calendar-write", "mcp:send", "mcp:campaigns"];

type PendingRequest = { clientId: string; clientName: string; redirectUri: string; state: string | null; codeChallenge: string; scope: string };
type Session = PendingRequest & { host: string; installClientId: string; verifier: string; install: { tokenUrl: string; origin: string } };
type CodeRecord = { clientId: string; redirectUri: string; codeChallenge: string; host: string; scope: string; token: string };
type TokenRecord = { host: string; token: string; scope: string; expires: number; licenseCheckedAt: number };

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID", "Access-Control-Expose-Headers": "Mcp-Session-Id, WWW-Authenticate", "Access-Control-Max-Age": "86400" };

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) => Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store", ...extra } });
const html = (body: string, status = 200) => new Response(body, { status, headers: PAGE_HEADERS });
const oauthError = (error: string, description: string, status = 400) => json({ error, error_description: description }, status);

function issuerOf(env: Env, request: Request): string {
	return (env.PUBLIC_URL ? new URL(env.PUBLIC_URL).origin : new URL(request.url).origin);
}

async function readForm(request: Request): Promise<URLSearchParams> {
	const text = await request.text();
	if (text.length > 20_000) return new URLSearchParams();
	if ((request.headers.get("Content-Type") ?? "").includes("application/json")) {
		try {
			const body = JSON.parse(text) as Record<string, unknown>;
			return new URLSearchParams(Object.entries(body).filter(([, value]) => typeof value === "string") as [string, string][]);
		} catch {
			return new URLSearchParams();
		}
	}
	return new URLSearchParams(text);
}

async function allow(env: Env, request: Request, name: string, limit: number): Promise<boolean> {
	const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
	const key = `rl:${name}:${await sha256Base64Url(ip)}:${Math.floor(Date.now() / 60000)}`;
	const count = Number((await env.GATEWAY_KV.get(key)) ?? "0");
	if (count >= limit) return false;
	await env.GATEWAY_KV.put(key, String(count + 1), { expirationTtl: 120 });
	return true;
}

// ---- Clients: registration is stateless, as on MailOS itself: the client id carries the app's name and return addresses.

function registerClient(body: unknown): Response {
	const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
	const redirectUris = Array.isArray(input.redirect_uris) ? input.redirect_uris.filter((uri): uri is string => typeof uri === "string") : [];
	if (!redirectUris.length || redirectUris.length > 10) return oauthError("invalid_redirect_uri", "Give between 1 and 10 redirect_uris.");
	for (const uri of redirectUris) if (uri.length > 500 || !isAllowedRedirectUri(uri)) return oauthError("invalid_redirect_uri", "A redirect URI is not allowed.");
	const name = typeof input.client_name === "string" ? input.client_name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80) : "";
	const clientName = name || new URL(redirectUris[0]).hostname || "AI app";
	const clientId = CLIENT_PREFIX + bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ n: clientName, r: redirectUris })));
	if (clientId.length > 4000) return oauthError("invalid_client_metadata", "Client metadata is too large.");
	return json({ client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: clientName, redirect_uris: redirectUris, grant_types: ["authorization_code"], response_types: ["code"], token_endpoint_auth_method: "none" }, 201);
}

function resolveClient(clientId: string): { name: string; redirectUris: string[] } | null {
	if (!clientId.startsWith(CLIENT_PREFIX) || clientId.length > 4000) return null;
	try {
		const padded = clientId.slice(CLIENT_PREFIX.length);
		const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((padded.length + 3) % 4));
		const data = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))) as { n?: unknown; r?: unknown };
		const redirectUris = Array.isArray(data.r) ? data.r.filter((uri): uri is string => typeof uri === "string" && isAllowedRedirectUri(uri)) : [];
		return redirectUris.length ? { name: typeof data.n === "string" ? data.n : "AI app", redirectUris } : null;
	} catch {
		return null;
	}
}

// ---- Authorization

async function authorize(env: Env, request: Request): Promise<Response> {
	const params = new URL(request.url).searchParams;
	const client = resolveClient(params.get("client_id") ?? "");
	const redirectUri = params.get("redirect_uri") ?? "";
	// Nothing is sent to a return address until the app and that address are known to match.
	if (!client || !client.redirectUris.includes(redirectUri)) return html(messagePage("Cannot connect", "This connection request is not valid. Start again from your AI app."), 400);
	const state = params.get("state");
	const fail = (error: string) => redirectBack(redirectUri, { error, ...(state ? { state } : {}) });
	if (params.get("response_type") !== "code") return fail("unsupported_response_type");
	const challenge = params.get("code_challenge") ?? "";
	if (params.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return fail("invalid_request");
	const scope = (params.get("scope") ?? "").split(/\s+/).filter((item) => SCOPES.includes(item)).join(" ");
	const pending = randomToken(24);
	const record: PendingRequest = { clientId: params.get("client_id") ?? "", clientName: client.name, redirectUri, state, codeChallenge: challenge, scope };
	await env.GATEWAY_KV.put(`p:${pending}`, JSON.stringify(record), { expirationTtl: PENDING_TTL });
	return html(connectPage({ pending, clientName: client.name, returnTo: new URL(redirectUri).host || new URL(redirectUri).protocol }));
}

function redirectBack(redirectUri: string, params: Record<string, string>): Response {
	const url = new URL(redirectUri);
	for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
	return new Response(null, { status: 302, headers: { Location: url.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

async function fetchLicenseProof(host: string, fetchFn: FetchFn): Promise<unknown> {
	try {
		const response = await fetchFn(`https://${host}/api/license/proof`, { headers: { Accept: "application/json", "User-Agent": "MailOS-Gateway/1.0" }, redirect: "manual", signal: AbortSignal.timeout(5000) });
		if (!response.ok) return null;
		const text = await response.text();
		return text.length < 8000 ? JSON.parse(text) : null;
	} catch {
		return null;
	}
}

async function licenseAllows(env: Env, host: string, fetchFn: FetchFn): Promise<boolean> {
	if (env.REQUIRE_LICENSE === "false") return true;
	return (await verifyLicenseProof(await fetchLicenseProof(host, fetchFn), host, env.LICENSE_PUBLIC_KEY || DEFAULT_LICENSE_PUBLIC_KEY)).ok;
}

async function connect(env: Env, request: Request, fetchFn: FetchFn): Promise<Response> {
	if (!(await allow(env, request, "connect", 20))) return html(messagePage("Too many tries", "Wait a minute, then try again."), 429);
	const form = await readForm(request);
	const pendingId = form.get("p") ?? "";
	const raw = pendingId ? await env.GATEWAY_KV.get(`p:${pendingId}`) : null;
	if (!raw) return html(messagePage("This link has expired", "Start the connection again from your AI app."), 400);
	const pending = JSON.parse(raw) as PendingRequest;
	const address = (form.get("address") ?? "").slice(0, 300);
	const issuer = issuerOf(env, request);
	const retry = (error: string) => html(connectPage({ pending: pendingId, clientName: pending.clientName, returnTo: new URL(pending.redirectUri).host || new URL(pending.redirectUri).protocol, error, value: address }), 200);

	const candidates = mailosHostCandidates(address, new URL(issuer).host);
	if (!candidates.length) return retry("Enter your MailOS address (for example mail.yourcompany.com) or your work email.");
	let install = null;
	for (const host of candidates) {
		install = await discoverInstall(host, fetchFn);
		if (install) break;
	}
	if (!install) return retry(`We could not find a MailOS server at ${candidates[0]}. Use the address you open MailOS with.`);
	if (!(await licenseAllows(env, install.host, fetchFn))) {
		return retry(`${install.host} does not have an active MailOS Pro or Team license, so it cannot use the 14 Technologies connector. You can still add https://${install.host}/mcp to your AI app as a custom connector.`);
	}

	// Register with that MailOS (its registration is stateless) and send the person there to sign in.
	let installClientId = "";
	try {
		const registered = await fetchFn(install.registerUrl, {
			method: "POST",
			headers: { "Content-Type": "application/json", Accept: "application/json", "User-Agent": "MailOS-Gateway/1.0" },
			body: JSON.stringify({ client_name: "MailOS AI connector (14 Technologies)", redirect_uris: [`${issuer}/callback`] }),
			redirect: "manual",
			signal: AbortSignal.timeout(5000),
		});
		const data = (await registered.json().catch(() => null)) as { client_id?: unknown } | null;
		if (registered.ok && data && typeof data.client_id === "string") installClientId = data.client_id;
	} catch { /* handled below */ }
	if (!installClientId) return retry(`${install.host} did not accept the connection. Try again in a moment.`);

	const verifier = randomToken(48);
	const stateId = randomToken(24);
	const session: Session = { ...pending, host: install.host, installClientId, verifier, install: { tokenUrl: install.tokenUrl, origin: install.origin } };
	await env.GATEWAY_KV.put(`s:${stateId}`, JSON.stringify(session), { expirationTtl: PENDING_TTL });
	await env.GATEWAY_KV.delete(`p:${pendingId}`);
	const target = new URL(install.authorizeUrl);
	target.searchParams.set("response_type", "code");
	target.searchParams.set("client_id", installClientId);
	target.searchParams.set("redirect_uri", `${issuer}/callback`);
	target.searchParams.set("state", stateId);
	target.searchParams.set("code_challenge", await sha256Base64Url(verifier));
	target.searchParams.set("code_challenge_method", "S256");
	const scopes = pending.scope.split(" ").filter((scope) => scope && (!install.scopes.length || install.scopes.includes(scope)));
	if (scopes.length) target.searchParams.set("scope", scopes.join(" "));
	return new Response(null, { status: 302, headers: { Location: target.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

async function callback(env: Env, request: Request, fetchFn: FetchFn): Promise<Response> {
	const params = new URL(request.url).searchParams;
	const stateId = params.get("state") ?? "";
	const raw = stateId ? await env.GATEWAY_KV.get(`s:${stateId}`) : null;
	if (!raw) return html(messagePage("This link has expired", "Start the connection again from your AI app."), 400);
	await env.GATEWAY_KV.delete(`s:${stateId}`); // one use
	const session = JSON.parse(raw) as Session;
	const back = (extra: Record<string, string>) => redirectBack(session.redirectUri, { ...extra, ...(session.state ? { state: session.state } : {}) });
	const code = params.get("code");
	if (params.get("error") || !code) return back({ error: "access_denied" });

	let token = "";
	let scope = session.scope;
	try {
		const response = await fetchFn(session.install.tokenUrl, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", "User-Agent": "MailOS-Gateway/1.0" },
			body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: session.installClientId, redirect_uri: `${issuerOf(env, request)}/callback`, code_verifier: session.verifier }).toString(),
			redirect: "manual",
			signal: AbortSignal.timeout(8000),
		});
		const data = (await response.json().catch(() => null)) as { access_token?: unknown; scope?: unknown } | null;
		if (response.ok && data && typeof data.access_token === "string" && data.access_token.length < 500) {
			token = data.access_token;
			if (typeof data.scope === "string") scope = data.scope.slice(0, 500);
		}
	} catch { /* handled below */ }
	if (!token) return back({ error: "server_error" });

	const ourCode = randomToken(32);
	const record: CodeRecord = { clientId: session.clientId, redirectUri: session.redirectUri, codeChallenge: session.codeChallenge, host: session.host, scope, token: await encryptSecret(env.GATEWAY_ENC_KEY, token) };
	await env.GATEWAY_KV.put(`c:${await sha256Base64Url(ourCode)}`, JSON.stringify(record), { expirationTtl: CODE_TTL });
	return back({ code: ourCode });
}

async function tokenEndpoint(env: Env, request: Request): Promise<Response> {
	if (!(await allow(env, request, "token", 60))) return oauthError("slow_down", "Too many requests.", 429);
	const form = await readForm(request);
	if (form.get("grant_type") !== "authorization_code") return oauthError("unsupported_grant_type", "Only authorization_code is supported. Connect again to get a new token.");
	const codeKey = `c:${await sha256Base64Url(form.get("code") ?? "")}`;
	const raw = form.get("code") ? await env.GATEWAY_KV.get(codeKey) : null;
	if (raw) await env.GATEWAY_KV.delete(codeKey); // one use, even if the checks below fail
	const invalid = () => oauthError("invalid_grant", "The code is invalid, expired or already used.");
	if (!raw) return invalid();
	const record = JSON.parse(raw) as CodeRecord;
	if (record.clientId !== form.get("client_id") || record.redirectUri !== form.get("redirect_uri")) return invalid();
	if (!(await pkceMatches(form.get("code_verifier") ?? "", record.codeChallenge))) return invalid();
	const accessToken = `gw_${randomToken(32)}`;
	const stored: TokenRecord = { host: record.host, token: record.token, scope: record.scope, expires: Date.now() + TOKEN_TTL * 1000, licenseCheckedAt: Date.now() };
	await env.GATEWAY_KV.put(`t:${await sha256Base64Url(accessToken)}`, JSON.stringify(stored), { expirationTtl: TOKEN_TTL });
	return json({ access_token: accessToken, token_type: "Bearer", expires_in: TOKEN_TTL, scope: record.scope });
}

// ---- MCP: pass the app's requests on to the person's own MailOS

function unauthorized(issuer: string, description?: string): Response {
	const challenge = `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource"${description ? `, error="invalid_token", error_description="${description}"` : ""}`;
	return json({ error: "unauthorized", error_description: description ?? "Sign in to connect MailOS." }, 401, { "WWW-Authenticate": challenge });
}

const FORWARDED_REQUEST_HEADERS = ["content-type", "accept", "mcp-protocol-version", "mcp-session-id", "last-event-id"];
const FORWARDED_RESPONSE_HEADERS = ["content-type", "mcp-session-id", "cache-control"];

async function proxyMcp(env: Env, request: Request, fetchFn: FetchFn): Promise<Response> {
	const issuer = issuerOf(env, request);
	const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
	if (!bearer?.startsWith("gw_")) return unauthorized(issuer);
	const key = `t:${await sha256Base64Url(bearer)}`;
	const raw = await env.GATEWAY_KV.get(key);
	if (!raw) return unauthorized(issuer, "The connection has expired. Connect again.");
	const record = JSON.parse(raw) as TokenRecord;
	const body = request.method === "POST" ? await request.arrayBuffer() : undefined;
	if (body && body.byteLength > MAX_BODY_BYTES) return json({ error: "payload_too_large" }, 413);

	// A license that lapses stops working within a day, without checking it on every request.
	if (env.REQUIRE_LICENSE !== "false" && Date.now() - record.licenseCheckedAt > LICENSE_RECHECK_MS) {
		if (!(await licenseAllows(env, record.host, fetchFn))) return json({ error: "license_required", error_description: `${record.host} no longer has an active MailOS Pro or Team license. Add https://${record.host}/mcp to your AI app directly instead.` }, 403);
		record.licenseCheckedAt = Date.now();
		await env.GATEWAY_KV.put(key, JSON.stringify(record), { expirationTtl: Math.max(60, Math.floor((record.expires - Date.now()) / 1000)) });
	}
	const token = await decryptSecret(env.GATEWAY_ENC_KEY, record.token);
	if (!token) return unauthorized(issuer, "The connection is no longer valid. Connect again.");

	const headers = new Headers({ Authorization: `Bearer ${token}`, "User-Agent": "MailOS-Gateway/1.0" });
	for (const name of FORWARDED_REQUEST_HEADERS) { const value = request.headers.get(name); if (value) headers.set(name, value); }
	let upstream: Response;
	try {
		upstream = await fetchFn(`https://${record.host}/mcp`, { method: request.method, headers, body, redirect: "manual" });
	} catch {
		return json({ error: "bad_gateway", error_description: `Could not reach ${record.host}.` }, 502);
	}
	// The person revoked the connection in MailOS (or the key was removed): the app must sign in again.
	if (upstream.status === 401) {
		await env.GATEWAY_KV.delete(key);
		return unauthorized(issuer, "Access was removed in MailOS. Connect again.");
	}
	const out = new Headers(CORS);
	for (const name of FORWARDED_RESPONSE_HEADERS) { const value = upstream.headers.get(name); if (value) out.set(name, value); }
	return new Response(upstream.body, { status: upstream.status, headers: out });
}

// ---- Router

export async function handle(request: Request, env: Env, fetchFn: FetchFn = fetch): Promise<Response> {
	const url = new URL(request.url);
	const path = url.pathname.replace(/\/+$/, "") || "/";
	const method = request.method;
	if (method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
	const issuer = issuerOf(env, request);

	if (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp") {
		return json({ resource: `${issuer}/mcp`, authorization_servers: [issuer], scopes_supported: SCOPES, bearer_methods_supported: ["header"], resource_name: "MailOS", resource_documentation: "https://github.com/14technologies/mailos/blob/main/docs/email-assistant-and-mcp.md" });
	}
	if (path === "/.well-known/oauth-authorization-server") {
		return json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, registration_endpoint: `${issuer}/register`, response_types_supported: ["code"], response_modes_supported: ["query"], grant_types_supported: ["authorization_code"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], scopes_supported: SCOPES, service_documentation: "https://github.com/14technologies/mailos/blob/main/docs/email-assistant-and-mcp.md" });
	}
	if (path === "/register" && method === "POST") {
		if (!(await allow(env, request, "register", 30))) return oauthError("slow_down", "Too many registrations. Try again in a minute.", 429);
		return registerClient(await request.json().catch(() => null));
	}
	if (path === "/authorize" && method === "GET") return authorize(env, request);
	if (path === "/connect" && method === "POST") return connect(env, request, fetchFn);
	if (path === "/callback" && method === "GET") return callback(env, request, fetchFn);
	if (path === "/token" && method === "POST") return tokenEndpoint(env, request);
	if (path === "/mcp" && ["POST", "GET", "DELETE"].includes(method)) return proxyMcp(env, request, fetchFn);
	if (path === "/health") return json({ ok: true });
	if (path === "/favicon.ico" || path === "/icon-512.png" || path === "/icon.png") return iconResponse();
	if (path === "/" && method === "GET") return html(homePage(issuer));
	return html(messagePage("Not found", `There is nothing at ${escapeHtml(path)}.`), 404);
}

export default {
	fetch(request: Request, env: Env): Promise<Response> {
		return handle(request, env);
	},
};
