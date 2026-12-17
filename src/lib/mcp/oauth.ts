/**
 * OAuth 2.1 sign-in for the MCP server, so AI apps that connect by URL (Claude, ChatGPT and other MCP
 * clients) can reach a mailbox without anyone pasting a key.
 *
 * - Clients register themselves (RFC 7591) or identify with a client metadata document URL (CIMD).
 *   Registration is stateless: the client id carries the client's name and redirect URIs, so nothing is
 *   stored until a person allows access. The "Allow access" screen always shows where the person will be
 *   sent back to.
 * - The person signs in to MailOS and chooses the mailboxes and permissions on the "Allow access" screen.
 * - The one-time code is exchanged (with PKCE, S256) for an MCP key: the same kind of key people create
 *   under Settings → API keys, listed there and revocable like any other.
 */
import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { apiKeys, mcpKeyMailboxes, oauthCodes } from "@/db/schema";
import { generateApiKey, scopesToJson } from "@/lib/api-keys";
import { hashSessionToken } from "@/lib/auth/session";
import { newId } from "@/lib/ids";

export const MCP_OAUTH_SCOPES = ["mcp:read", "mcp:draft", "mcp:organize", "mcp:request-send", "mcp:calendar-read", "mcp:calendar-write", "mcp:send", "mcp:campaigns"] as const;
export type McpOAuthScope = (typeof MCP_OAUTH_SCOPES)[number];
const CODE_LIFETIME_MS = 10 * 60 * 1000;
const CLIENT_PREFIX = "mailos-client.";

export interface OAuthClient {
	clientId: string;
	name: string;
	redirectUris: string[];
	clientUri?: string;
}

/** The public address of this MailOS server, as people and AI apps reach it. */
export function oauthIssuer(env: CloudflareEnv, request: Request): string {
	if (env.APP_URL) return new URL(env.APP_URL).origin;
	const url = new URL(request.url);
	const host = (request.headers.get("x-forwarded-host")?.split(",")[0] ?? request.headers.get("Host") ?? url.host).trim();
	return `${url.protocol}//${host}`;
}

export function protectedResourceMetadata(issuer: string) {
	return {
		resource: `${issuer}/mcp`,
		authorization_servers: [issuer],
		scopes_supported: [...MCP_OAUTH_SCOPES],
		bearer_methods_supported: ["header"],
		resource_name: "MailOS",
		resource_documentation: `${issuer}/settings/api-keys`,
	};
}

export function authorizationServerMetadata(issuer: string) {
	return {
		issuer,
		authorization_endpoint: `${issuer}/oauth/authorize`,
		token_endpoint: `${issuer}/api/oauth/token`,
		registration_endpoint: `${issuer}/api/oauth/register`,
		response_types_supported: ["code"],
		response_modes_supported: ["query"],
		grant_types_supported: ["authorization_code"],
		code_challenge_methods_supported: ["S256"],
		token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
		scopes_supported: [...MCP_OAUTH_SCOPES],
		client_id_metadata_document_supported: true,
		service_documentation: `${issuer}/settings/api-keys`,
	};
}

/** CORS for the endpoints browser-based MCP clients call directly. Access tokens never ride on cookies. */
export function oauthCorsHeaders(): Record<string, string> {
	return {
		"Access-Control-Allow-Origin": "*",
		"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
		"Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Protocol-Version",
		"Access-Control-Max-Age": "86400",
	};
}

export function oauthJson(body: unknown, status = 200): Response {
	return Response.json(body, { status, headers: { ...oauthCorsHeaders(), "Cache-Control": "no-store" } });
}

/** Redirect URIs an AI app may use: https anywhere, http only on this computer, or an app's own scheme. */
export function isAllowedRedirectUri(value: string): boolean {
	let url: URL;
	try { url = new URL(value); } catch { return false; }
	if (url.hash) return false;
	const scheme = url.protocol.slice(0, -1).toLowerCase();
	if (scheme === "https") return true;
	if (scheme === "http") return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if (["javascript", "data", "file", "blob", "vbscript", "about", "ftp", "ws", "wss"].includes(scheme)) return false;
	// Desktop apps (Cursor, VS Code and others) return through their own URL scheme.
	return /^[a-z][a-z0-9+.-]{2,}$/.test(scheme);
}

function base64UrlEncode(text: string): string {
	const bytes = new TextEncoder().encode(text);
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(text: string): string {
	const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
	const binary = atob(padded);
	return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

function cleanName(value: unknown, fallback: string): string {
	const name = typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80) : "";
	return name || fallback;
}

/** Dynamic client registration (RFC 7591). Returns the registration response, or an OAuth error. */
export function registerClient(body: unknown): { ok: true; response: Record<string, unknown> } | { ok: false; error: string; description: string } {
	const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
	const redirectUris = Array.isArray(input.redirect_uris) ? input.redirect_uris.filter((uri): uri is string => typeof uri === "string") : [];
	if (!redirectUris.length || redirectUris.length > 10) return { ok: false, error: "invalid_redirect_uri", description: "Give between 1 and 10 redirect_uris." };
	for (const uri of redirectUris) if (uri.length > 500 || !isAllowedRedirectUri(uri)) return { ok: false, error: "invalid_redirect_uri", description: `Redirect URI not allowed: ${uri.slice(0, 120)}` };
	const name = cleanName(input.client_name, new URL(redirectUris[0]).hostname || "AI app");
	const clientUri = typeof input.client_uri === "string" && /^https:\/\//.test(input.client_uri) ? input.client_uri.slice(0, 300) : undefined;
	const clientId = CLIENT_PREFIX + base64UrlEncode(JSON.stringify({ n: name, r: redirectUris, u: clientUri }));
	if (clientId.length > 4000) return { ok: false, error: "invalid_client_metadata", description: "Client metadata is too large." };
	return {
		ok: true,
		response: {
			client_id: clientId,
			client_id_issued_at: Math.floor(Date.now() / 1000),
			client_name: name,
			redirect_uris: redirectUris,
			grant_types: ["authorization_code"],
			response_types: ["code"],
			token_endpoint_auth_method: "none",
			...(clientUri ? { client_uri: clientUri } : {}),
		},
	};
}

/** Reads a client id: a registered (self-describing) client, or a client metadata document URL. */
export async function resolveClient(clientId: string): Promise<OAuthClient | null> {
	if (!clientId || clientId.length > 4000) return null;
	if (clientId.startsWith(CLIENT_PREFIX)) {
		try {
			const data = JSON.parse(base64UrlDecode(clientId.slice(CLIENT_PREFIX.length))) as { n?: unknown; r?: unknown; u?: unknown };
			const redirectUris = Array.isArray(data.r) ? data.r.filter((uri): uri is string => typeof uri === "string" && isAllowedRedirectUri(uri)) : [];
			if (!redirectUris.length) return null;
			return { clientId, name: cleanName(data.n, "AI app"), redirectUris, clientUri: typeof data.u === "string" ? data.u : undefined };
		} catch {
			return null;
		}
	}
	if (/^https:\/\/[^/]+\/.+/.test(clientId)) {
		const fetched = await fetchClientMetadataDocument(clientId);
		if (fetched) return fetched;
		const known = KNOWN_CLIENTS[clientId];
		return known ? { clientId, name: known.name, redirectUris: known.redirectUris, clientUri: known.clientUri } : null;
	}
	return null;
}

const METADATA_MAX_REDIRECTS = 3;

/**
 * Well-known AI apps whose metadata document address is fixed and published. If MailOS cannot read the
 * document (a Worker's request to another Cloudflare site can be blocked or slow), the app is still
 * recognised, but only ever with these return addresses, so nothing a network failure returns can widen them.
 */
const KNOWN_CLIENTS: Record<string, { name: string; redirectUris: string[]; clientUri: string }> = {
	"https://claude.ai/oauth/mcp-oauth-client-metadata": { name: "Claude", redirectUris: ["https://claude.ai/api/mcp/auth_callback"], clientUri: "https://claude.ai" },
};

/**
 * Fetches a client metadata document. AI apps such as Claude publish theirs at an https address that can
 * redirect (for example when a site moves to a new domain), so a few https redirects are followed. The
 * document must still name the address it was asked for as its own client_id. Why a document is refused is
 * logged, so a failed connection can be traced.
 */
async function fetchClientMetadataDocument(clientId: string): Promise<OAuthClient | null> {
	const refuse = (reason: string) => { console.warn(JSON.stringify({ oauth: "client-metadata-refused", clientId: clientId.slice(0, 200), reason })); return null; };
	try {
		let url = new URL(clientId);
		if (url.protocol !== "https:" || url.username || url.password || url.hash) return refuse("address not allowed");
		let response: Response | null = null;
		for (let hop = 0; hop <= METADATA_MAX_REDIRECTS; hop++) {
			response = await fetch(url.toString(), { headers: { Accept: "application/json", "User-Agent": "MailOS-OAuth/1.0 (client metadata)" }, redirect: "manual", signal: AbortSignal.timeout(5000) });
			if (response.status < 300 || response.status >= 400) break;
			const location = response.headers.get("Location");
			if (!location) return refuse("redirect without a location");
			const next = new URL(location, url);
			if (next.protocol !== "https:" || next.username || next.password) return refuse("redirect to a non-https address");
			url = next;
			response = null;
		}
		if (!response) return refuse("too many redirects");
		if (!response.ok) return refuse(`HTTP ${response.status}`);
		const text = await response.text();
		if (text.length > 20_000) return refuse("document too large");
		const data = JSON.parse(text) as Record<string, unknown>;
		if (data.client_id !== clientId) return refuse("client_id in the document does not match its address");
		const redirectUris = Array.isArray(data.redirect_uris) ? data.redirect_uris.filter((uri): uri is string => typeof uri === "string" && isAllowedRedirectUri(uri)) : [];
		if (!redirectUris.length) return refuse("no allowed redirect_uris");
		return { clientId, name: cleanName(data.client_name, new URL(clientId).hostname), redirectUris, clientUri: typeof data.client_uri === "string" ? data.client_uri : undefined };
	} catch (error) {
		return refuse(error instanceof Error ? error.message : "fetch failed");
	}
}

export function parseScopeParam(scope: string | null | undefined): McpOAuthScope[] {
	const requested = (scope ?? "").split(/\s+/).filter((item): item is McpOAuthScope => (MCP_OAUTH_SCOPES as readonly string[]).includes(item));
	return [...new Set(requested)];
}

function randomToken(bytes = 32): string {
	const data = crypto.getRandomValues(new Uint8Array(bytes));
	let binary = "";
	for (const byte of data) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function s256(verifier: string): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
	let binary = "";
	for (const byte of digest) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function createAuthorizationCode(env: CloudflareEnv, input: { client: OAuthClient; redirectUri: string; codeChallenge: string; userId: string; scopes: McpOAuthScope[]; mailboxIds: string[] }): Promise<string> {
	const code = randomToken();
	await getDb(env).insert(oauthCodes).values({
		id: newId("oac"),
		codeHash: await hashSessionToken(code),
		clientId: input.client.clientId.slice(0, 4000),
		clientName: input.client.name,
		redirectUri: input.redirectUri,
		codeChallenge: input.codeChallenge,
		userId: input.userId,
		scopes: JSON.stringify(input.scopes),
		mailboxIds: JSON.stringify(input.mailboxIds),
		expiresAt: new Date(Date.now() + CODE_LIFETIME_MS),
	});
	return code;
}

/** Exchanges a one-time code for an MCP key. Every failure is the same `invalid_grant`, as OAuth asks. */
export async function exchangeAuthorizationCode(env: CloudflareEnv, input: { code: string; clientId: string; redirectUri: string; codeVerifier: string }): Promise<{ accessToken: string; scopes: string[] } | null> {
	if (!input.code || !input.codeVerifier || input.codeVerifier.length < 43 || input.codeVerifier.length > 128) return null;
	const db = getDb(env);
	const [row] = await db.select().from(oauthCodes).where(and(eq(oauthCodes.codeHash, await hashSessionToken(input.code)), gt(oauthCodes.expiresAt, new Date()), isNull(oauthCodes.usedAt))).limit(1);
	if (!row || row.clientId !== input.clientId || row.redirectUri !== input.redirectUri) return null;
	if ((await s256(input.codeVerifier)) !== row.codeChallenge) return null;
	const consumed = await db.update(oauthCodes).set({ usedAt: new Date() }).where(and(eq(oauthCodes.id, row.id), isNull(oauthCodes.usedAt))).returning({ id: oauthCodes.id });
	if (!consumed.length) return null;
	const scopes = JSON.parse(row.scopes) as string[];
	const mailboxIds = JSON.parse(row.mailboxIds) as string[];
	const { fullKey, prefix, hash, sha256 } = await generateApiKey();
	const id = newId("key");
	await db.insert(apiKeys).values({ id, kind: "mcp", userId: row.userId, name: `${row.clientName} (connected app)`.slice(0, 100), prefix, keyHash: hash, keySha256: sha256, scopes: scopesToJson(scopes) });
	if (mailboxIds.length) await db.insert(mcpKeyMailboxes).values(mailboxIds.map((mailboxId) => ({ keyId: id, mailboxId })));
	return { accessToken: fullKey, scopes };
}
