import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import test from "node:test";
import { discoverInstall } from "../gateway/src/discovery.ts";
import { isSafePublicHost, mailosHostCandidates } from "../gateway/src/hosts.ts";
import { handle } from "../gateway/src/index.ts";
import { verifyLicenseProof } from "../gateway/src/license.ts";

const b64url = (buffer) => Buffer.from(buffer).toString("base64url");
const keys = generateKeyPairSync("ed25519");
const publicKey = Buffer.from(keys.publicKey.export({ format: "der", type: "spki" }).subarray(-32)).toString("base64");
const GATEWAY = "https://mcp.14technologies.com";

function signedProof(overrides = {}) {
	const token = JSON.stringify({ site: "mail.acme.test.example.com", product: "mailos-pro", status: "active", expires: null, ...overrides });
	return { token, signature: sign(null, Buffer.from(token), keys.privateKey).toString("base64") };
}

function memoryKv() {
	const store = new Map();
	return { store, get: async (key) => store.get(key) ?? null, put: async (key, value) => void store.set(key, value), delete: async (key) => void store.delete(key) };
}

function envFor(extra = {}) {
	return { GATEWAY_KV: memoryKv(), GATEWAY_ENC_KEY: randomBytes(32).toString("base64"), PUBLIC_URL: GATEWAY, LICENSE_PUBLIC_KEY: publicKey, ...extra };
}

const HOST = "mail.acme.example.com";
const INSTALL_TOKEN = "ep_installtoken_1234567890";

/** A pretend MailOS server. `state` records what the gateway sent it. */
function fakeInstall({ proof = signedProof({ site: HOST }), resource = `https://${HOST}/mcp`, authorize = `https://${HOST}/oauth/authorize`, mcpStatus = 200 } = {}) {
	const state = { mcpCalls: [], tokenForm: null };
	const fetchFn = async (input, init = {}) => {
		const url = new URL(typeof input === "string" ? input : input.url);
		const reply = (body, status = 200, headers = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
		if (url.host !== HOST) return reply({ error: "unreachable" }, 404);
		if (url.pathname === "/.well-known/oauth-protected-resource") return reply({ resource, authorization_servers: [`https://${HOST}`] });
		if (url.pathname === "/.well-known/oauth-authorization-server") return reply({ issuer: `https://${HOST}`, authorization_endpoint: authorize, token_endpoint: `https://${HOST}/api/oauth/token`, registration_endpoint: `https://${HOST}/api/oauth/register`, code_challenge_methods_supported: ["S256"], scopes_supported: ["mcp:read", "mcp:draft"] });
		if (url.pathname === "/api/license/proof") return proof ? reply(proof) : reply({ error: "no_active_license" }, 404);
		if (url.pathname === "/api/oauth/register") return reply({ client_id: "mailos-client.fake" }, 201);
		if (url.pathname === "/api/oauth/token") { state.tokenForm = new URLSearchParams(String(init.body)); return reply({ access_token: INSTALL_TOKEN, token_type: "Bearer", scope: "mcp:read" }); }
		if (url.pathname === "/mcp") {
			state.mcpCalls.push({ method: init.method, auth: new Headers(init.headers).get("Authorization"), body: init.body ? Buffer.from(init.body).toString() : "" });
			return mcpStatus === 200 ? reply({ jsonrpc: "2.0", id: 1, result: { ok: true } }, 200, { "Mcp-Session-Id": "abc", "X-Secret": "dropped" }) : reply({ error: "unauthorized" }, mcpStatus);
		}
		return reply({}, 404);
	};
	return { fetchFn, state };
}

const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
async function registerApp(env, fetchFn) {
	const response = await handle(new Request(`${GATEWAY}/register`, { method: "POST", body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT] }) }), env, fetchFn);
	assert.equal(response.status, 201);
	return (await response.json()).client_id;
}
const verifier = b64url(randomBytes(48));
const challenge = b64url(createHash("sha256").update(verifier).digest());

async function startAuthorize(env, fetchFn, clientId) {
	const url = new URL(`${GATEWAY}/authorize`);
	for (const [key, value] of Object.entries({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, state: "app-state", code_challenge: challenge, code_challenge_method: "S256", scope: "mcp:read mcp:send" })) url.searchParams.set(key, value);
	const response = await handle(new Request(url), env, fetchFn);
	const page = await response.text();
	return { response, pending: /name="p" value="([^"]+)"/.exec(page)?.[1], page };
}
const post = (path, fields) => new Request(`${GATEWAY}${path}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

async function fullConnect(env, install, address = "you@acme.example.com") {
	const clientId = await registerApp(env, install.fetchFn);
	const { pending } = await startAuthorize(env, install.fetchFn, clientId);
	const connected = await handle(post("/connect", { p: pending, address }), env, install.fetchFn);
	assert.equal(connected.status, 302, await connected.clone().text());
	const target = new URL(connected.headers.get("Location"));
	const back = await handle(new Request(`${GATEWAY}/callback?code=install-code&state=${target.searchParams.get("state")}`), env, install.fetchFn);
	assert.equal(back.status, 302);
	const returned = new URL(back.headers.get("Location"));
	const tokenResponse = await handle(post("/token", { grant_type: "authorization_code", code: returned.searchParams.get("code"), client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier }), env, install.fetchFn);
	return { clientId, target, returned, tokenResponse };
}

test("people can type an email, a domain or a link; unsafe hosts are refused", () => {
	assert.deepEqual(mailosHostCandidates("Sam@Acme.com", "mcp.14technologies.com"), ["mail.acme.com", "acme.com"]);
	assert.deepEqual(mailosHostCandidates("https://mail.acme.com/inbox?x=1", "mcp.14technologies.com"), ["mail.acme.com"]);
	assert.deepEqual(mailosHostCandidates("acme.com", "mcp.14technologies.com"), ["acme.com", "mail.acme.com"]);
	for (const bad of ["", "localhost", "127.0.0.1", "10.0.0.5", "mail.acme.com:8443", "intranet.corp", "printer.local", "a b.com", "http://[::1]/", "mcp.14technologies.com"]) {
		assert.deepEqual(mailosHostCandidates(bad, "mcp.14technologies.com"), [], bad);
	}
	assert.equal(isSafePublicHost("mail.acme.com"), true);
	assert.equal(isSafePublicHost("1.2.3.4"), false);
	assert.equal(isSafePublicHost("123.456"), false);
});

test("license proofs: only a signed, active, unexpired Pro or Team license for that exact site passes", async () => {
	const ok = await verifyLicenseProof(signedProof({ site: HOST }), HOST, publicKey);
	assert.equal(ok.ok, true);
	assert.equal(ok.plan, "pro");
	assert.equal((await verifyLicenseProof(signedProof({ site: HOST, product: "mailos-team" }), HOST, publicKey)).plan, "team");
	assert.equal((await verifyLicenseProof(signedProof({ site: "other.example.com" }), HOST, publicKey)).ok, false, "another site's license");
	assert.equal((await verifyLicenseProof(signedProof({ site: HOST, status: "suspended" }), HOST, publicKey)).ok, false);
	assert.equal((await verifyLicenseProof(signedProof({ site: HOST, product: "dineos" }), HOST, publicKey)).ok, false);
	assert.equal((await verifyLicenseProof(signedProof({ site: HOST, expires: 1000 }), HOST, publicKey)).ok, false, "expired");
	assert.equal((await verifyLicenseProof(signedProof({ site: HOST, expires: Math.floor(Date.now() / 1000) + 3600 }), HOST, publicKey)).ok, true);
	const forged = { ...signedProof({ site: HOST }), token: JSON.stringify({ site: HOST, product: "mailos-team", status: "active" }) };
	assert.equal((await verifyLicenseProof(forged, HOST, publicKey)).ok, false, "edited token");
	assert.equal((await verifyLicenseProof(null, HOST, publicKey)).ok, false);
});

test("discovery only trusts a MailOS that serves everything from its own https origin", async () => {
	assert.ok(await discoverInstall(HOST, fakeInstall().fetchFn));
	assert.equal(await discoverInstall(HOST, fakeInstall({ resource: "https://elsewhere.example.com/mcp" }).fetchFn), null);
	assert.equal(await discoverInstall(HOST, fakeInstall({ authorize: "https://evil.example.net/oauth/authorize" }).fetchFn), null);
	assert.equal(await discoverInstall("127.0.0.1", fakeInstall().fetchFn), null);
});

test("a person connects an AI app to their own MailOS end to end", async () => {
	const env = envFor();
	const install = fakeInstall();
	const { target, returned, tokenResponse } = await fullConnect(env, install);

	assert.equal(target.origin + target.pathname, `https://${HOST}/oauth/authorize`);
	assert.equal(target.searchParams.get("redirect_uri"), `${GATEWAY}/callback`);
	assert.equal(target.searchParams.get("code_challenge_method"), "S256");
	assert.equal(target.searchParams.get("scope"), "mcp:read", "scopes the MailOS does not offer are dropped");
	assert.equal(returned.origin + returned.pathname, REDIRECT);
	assert.equal(returned.searchParams.get("state"), "app-state");
	assert.equal(install.state.tokenForm.get("grant_type"), "authorization_code");
	assert.ok(install.state.tokenForm.get("code_verifier"));

	assert.equal(tokenResponse.status, 200);
	const token = await tokenResponse.json();
	assert.match(token.access_token, /^gw_/);

	// Stored values never contain the MailOS token in the clear.
	for (const value of env.GATEWAY_KV.store.values()) assert.equal(value.includes(INSTALL_TOKEN), false);

	const mcp = await handle(new Request(`${GATEWAY}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${token.access_token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' }), env, install.fetchFn);
	assert.equal(mcp.status, 200);
	assert.equal(mcp.headers.get("Mcp-Session-Id"), "abc");
	assert.equal(mcp.headers.get("X-Secret"), null, "other upstream headers are not passed on");
	assert.equal(install.state.mcpCalls.length, 1);
	assert.equal(install.state.mcpCalls[0].auth, `Bearer ${INSTALL_TOKEN}`, "MailOS sees its own token, not the gateway's");
	assert.equal(install.state.mcpCalls[0].body, '{"jsonrpc":"2.0","id":1,"method":"tools/list"}');
});

test("codes work once, need the right PKCE verifier, and the return address must match", async () => {
	const env = envFor();
	const install = fakeInstall();
	const clientId = await registerApp(env, install.fetchFn);
	const { pending } = await startAuthorize(env, install.fetchFn, clientId);
	const connected = await handle(post("/connect", { p: pending, address: HOST }), env, install.fetchFn);
	const stateId = new URL(connected.headers.get("Location")).searchParams.get("state");
	const code = new URL((await handle(new Request(`${GATEWAY}/callback?code=c&state=${stateId}`), env, install.fetchFn)).headers.get("Location")).searchParams.get("code");
	const exchange = (fields) => handle(post("/token", { grant_type: "authorization_code", code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier, ...fields }), env, install.fetchFn);
	assert.equal((await exchange({ code_verifier: b64url(randomBytes(48)) })).status, 400, "wrong verifier");
	assert.equal((await exchange({})).status, 400, "the failed try used the code up");

	const second = await handle(new Request(`${GATEWAY}/callback?code=c&state=${stateId}`), env, install.fetchFn);
	assert.equal(second.status, 400, "the sign-in state is single use");
});

test("an unknown or mismatched return address gets an error page, never a redirect", async () => {
	const env = envFor();
	const clientId = await registerApp(env, fakeInstall().fetchFn);
	const url = new URL(`${GATEWAY}/authorize`);
	for (const [key, value] of Object.entries({ response_type: "code", client_id: clientId, redirect_uri: "https://attacker.example.net/cb", code_challenge: challenge, code_challenge_method: "S256" })) url.searchParams.set(key, value);
	const response = await handle(new Request(url), env, fakeInstall().fetchFn);
	assert.equal(response.status, 400);
	assert.equal(response.headers.get("Location"), null);
	const bad = await handle(new Request(`${GATEWAY}/register`, { method: "POST", body: JSON.stringify({ redirect_uris: ["javascript:alert(1)"] }) }), env, fakeInstall().fetchFn);
	assert.equal(bad.status, 400);
});

test("a MailOS without an active Pro or Team license is told to connect directly", async () => {
	const install = fakeInstall({ proof: null });
	const env = envFor();
	const clientId = await registerApp(env, install.fetchFn);
	const { pending } = await startAuthorize(env, install.fetchFn, clientId);
	const blocked = await handle(post("/connect", { p: pending, address: HOST }), env, install.fetchFn);
	assert.equal(blocked.status, 200);
	const page = await blocked.text();
	assert.match(page, /Pro or Team license/);
	assert.match(page, new RegExp(`https://${HOST.replace(/\./g, "\\.")}/mcp`));

	const open = envFor({ REQUIRE_LICENSE: "false" });
	const done = await fullConnect(open, install);
	assert.equal(done.tokenResponse.status, 200, "open mode connects any MailOS");
});

test("the gateway rejects requests without a valid token, and an access removed in MailOS signs the app out", async () => {
	const env = envFor();
	const none = await handle(new Request(`${GATEWAY}/mcp`, { method: "POST", body: "{}" }), env, fakeInstall().fetchFn);
	assert.equal(none.status, 401);
	assert.match(none.headers.get("WWW-Authenticate"), /resource_metadata="https:\/\/mcp\.14technologies\.com\/\.well-known\/oauth-protected-resource"/);
	assert.equal((await handle(new Request(`${GATEWAY}/mcp`, { method: "POST", headers: { Authorization: "Bearer gw_nope" }, body: "{}" }), env, fakeInstall().fetchFn)).status, 401);

	const revoked = fakeInstall({ mcpStatus: 401 });
	const { tokenResponse } = await fullConnect(env, revoked);
	const { access_token } = await tokenResponse.json();
	const call = () => handle(new Request(`${GATEWAY}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${access_token}` }, body: "{}" }), env, revoked.fetchFn);
	assert.equal((await call()).status, 401);
	assert.equal((await call()).status, 401);
	assert.equal(revoked.state.mcpCalls.length, 1, "the dead token is forgotten, so MailOS is not asked again");
});

test("the discovery documents describe the gateway's own endpoints", async () => {
	const env = envFor();
	const resource = await (await handle(new Request(`${GATEWAY}/.well-known/oauth-protected-resource`), env)).json();
	assert.equal(resource.resource, `${GATEWAY}/mcp`);
	const meta = await (await handle(new Request(`${GATEWAY}/.well-known/oauth-authorization-server`), env)).json();
	assert.equal(meta.registration_endpoint, `${GATEWAY}/register`);
	assert.deepEqual(meta.code_challenge_methods_supported, ["S256"]);
});
