import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { build } from "esbuild";

// OAuth sign-in for AI apps connecting to /mcp: registration, return addresses, metadata and scopes.
const project = join(dirname(fileURLToPath(import.meta.url)), "..");
const temporary = mkdtempSync(join(project, "node_modules", "mcp-oauth-test-"));
after(() => rmSync(temporary, { recursive: true, force: true }));
const mocks = {
	"@/db": "export function getDb(){throw new Error('no database in this test')}",
	"@/db/schema": "export const apiKeys={};export const mcpKeyMailboxes={};export const oauthCodes={};",
	"@/lib/api-keys": "export async function generateApiKey(){return {}};export function scopesToJson(s){return JSON.stringify(s)}",
	"@/lib/auth/session": "export async function hashSessionToken(t){return t}",
	"@/lib/ids": "export function newId(p){return p+'_x'}",
};
await build({ entryPoints: [join(project, "src/lib/mcp/oauth.ts")], outfile: join(temporary, "oauth.mjs"), bundle: true, platform: "node", format: "esm", packages: "external", alias: { "@": join(project, "src") }, logLevel: "silent", plugins: [{ name: "oauth-fixtures", setup(builder) {
	builder.onResolve({ filter: /^@\/(db|db\/schema|lib\/api-keys|lib\/auth\/session|lib\/ids)$/ }, (args) => ({ path: args.path, namespace: "mock" }));
	builder.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({ contents: mocks[args.path], loader: "js" }));
} }] });
const oauth = await import(pathToFileURL(join(temporary, "oauth.mjs")).href);

test("return addresses: https anywhere, http only on this computer, app schemes, never script or file", () => {
	for (const ok of ["https://claude.ai/api/mcp/auth_callback", "https://chatgpt.com/connector_platform_oauth_redirect", "http://localhost:6274/oauth/callback", "http://127.0.0.1:33418/", "cursor://anysphere.cursor-mcp/oauth/callback", "vscode://vscode.github-authentication/did-authenticate"]) assert.equal(oauth.isAllowedRedirectUri(ok), true, ok);
	for (const bad of ["http://evil.example/cb", "javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "https://claude.ai/cb#frag", "not a url", "ab://x"]) assert.equal(oauth.isAllowedRedirectUri(bad), false, bad);
});

test("a registered client reads back with its name and return addresses", async () => {
	const result = oauth.registerClient({ client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] });
	assert.equal(result.ok, true);
	const client = await oauth.resolveClient(result.response.client_id);
	assert.deepEqual(client.redirectUris, ["https://claude.ai/api/mcp/auth_callback"]);
	assert.equal(client.name, "Claude");
	assert.equal(result.response.token_endpoint_auth_method, "none");
});

test("registration refuses unsafe or missing return addresses", () => {
	assert.equal(oauth.registerClient({ redirect_uris: [] }).ok, false);
	assert.equal(oauth.registerClient({ redirect_uris: ["http://evil.example/cb"] }).ok, false);
	assert.equal(oauth.registerClient(null).ok, false);
	const long = oauth.registerClient({ client_name: "x".repeat(500), redirect_uris: ["https://a.example/cb"] });
	assert.equal(long.ok, true);
	assert.ok(long.response.client_name.length <= 80);
});

test("an unknown or tampered client id is not accepted", async () => {
	assert.equal(await oauth.resolveClient("random"), null);
	assert.equal(await oauth.resolveClient("mailos-client.not-base64!!"), null);
	const forged = "mailos-client." + Buffer.from(JSON.stringify({ n: "x", r: ["javascript:alert(1)"] })).toString("base64url");
	assert.equal(await oauth.resolveClient(forged), null);
});

test("metadata points AI apps at this server's sign-in and the MCP endpoint", () => {
	const resource = oauth.protectedResourceMetadata("https://mail.example.com");
	assert.equal(resource.resource, "https://mail.example.com/mcp");
	assert.deepEqual(resource.authorization_servers, ["https://mail.example.com"]);
	const server = oauth.authorizationServerMetadata("https://mail.example.com");
	assert.equal(server.authorization_endpoint, "https://mail.example.com/oauth/authorize");
	assert.equal(server.token_endpoint, "https://mail.example.com/api/oauth/token");
	assert.equal(server.registration_endpoint, "https://mail.example.com/api/oauth/register");
	assert.deepEqual(server.code_challenge_methods_supported, ["S256"]);
	assert.ok(server.scopes_supported.includes("mcp:send") && server.scopes_supported.includes("mcp:campaigns"));
});

test("only known MCP scopes are read from a scope request", () => {
	assert.deepEqual(oauth.parseScopeParam("mcp:read mcp:send admin:all mcp:read"), ["mcp:read", "mcp:send"]);
	assert.deepEqual(oauth.parseScopeParam(null), []);
});

test("a client metadata document is read, including through an https redirect", async () => {
	const id = "https://claude.ai/oauth/mcp-oauth-client-metadata";
	const doc = { client_id: id, client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"] };
	const real = globalThis.fetch;
	try {
		globalThis.fetch = async (url) => String(url) === id
			? new Response(null, { status: 301, headers: { Location: "https://claude.com/oauth/mcp-oauth-client-metadata" } })
			: new Response(JSON.stringify(doc), { status: 200 });
		const client = await oauth.resolveClient(id);
		assert.equal(client.name, "Claude");
		assert.equal(client.redirectUris.length, 2);
		const other = "https://app.example.net/oauth/client.json";
		globalThis.fetch = async () => new Response(JSON.stringify({ ...doc, client_id: "https://evil.example/x" }), { status: 200 });
		assert.equal(await oauth.resolveClient(other), null);
		globalThis.fetch = async () => new Response(null, { status: 302, headers: { Location: "http://app.example.net/insecure" } });
		assert.equal(await oauth.resolveClient(other), null);
	} finally { globalThis.fetch = real; }
});

test("a well-known app is still recognised when its document cannot be read, with fixed return addresses", async () => {
	const id = "https://claude.ai/oauth/mcp-oauth-client-metadata";
	const real = globalThis.fetch;
	try {
		globalThis.fetch = async () => new Response("blocked", { status: 403 });
		const client = await oauth.resolveClient(id);
		assert.equal(client.name, "Claude");
		assert.deepEqual(client.redirectUris, ["https://claude.ai/api/mcp/auth_callback"]);
		assert.equal(await oauth.resolveClient("https://evil.example/oauth/client"), null);
	} finally { globalThis.fetch = real; }
});
