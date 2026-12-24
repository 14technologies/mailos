import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

// MCP server, API v1, webhooks, activity and session-only routes against a real (in-memory) database.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-integrations-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	stdin: {
		contents: `
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
			export { getDb } from "./src/db/index.ts";
			export { createSession } from "./src/lib/auth/session.ts";
			export { generateApiKey } from "./src/lib/api-keys.ts";
			export { createMailOSMcpHandler } from "./src/lib/mcp/server.ts";
			export { dispatchWebhooks } from "./src/lib/email/webhooks.ts";
			export { parseListLimit } from "./src/lib/api/list-limit.ts";
			export { hasValidSessionMutationOrigin } from "./src/lib/auth/origin.ts";
			export { findSendMailboxId } from "./src/app/api/v1/send/utils.ts";
			export { POST as apiSend } from "./src/app/api/v1/send/route.ts";
			export { GET as apiMessages } from "./src/app/api/v1/messages/route.ts";
			export { PATCH as apiUpdateAccount } from "./src/app/api/v1/accounts/[id]/route.ts";
			export { GET as activity } from "./src/app/api/activity/route.ts";
			export { GET as auditLogs } from "./src/app/api/audit-logs/route.ts";
			export { POST as adminCreateKey } from "./src/app/api/admin/api-keys/utils.ts";
			export { POST as appSend } from "./src/app/api/send/route.ts";
			export { PUT as backupSettings, POST as runBackup } from "./src/app/api/backups/route.ts";
			export { POST as restoreBackup } from "./src/app/api/backups/restore/route.ts";
			export { DELETE as deleteBackup } from "./src/app/api/backups/[id]/route.ts";
			export { POST as createCampaign } from "./src/app/api/campaigns/route.ts";
			export { PATCH as changeCampaign, DELETE as deleteCampaign } from "./src/app/api/campaigns/[id]/route.ts";
			export { POST as testCampaign } from "./src/app/api/campaigns/[id]/test/route.ts";
			export { POST as campaignAssist } from "./src/app/api/campaigns/assist/route.ts";
			export { POST as threadAssist } from "./src/app/api/messages/[messageId]/assist/route.ts";
			export { POST as testWebhook } from "./src/app/api/webhooks/[id]/test/route.ts";
			export { getActivityDetails, getActivityLabel } from "./src/app/(admin)/activity/utils.ts";
			export { ACTIVITY_GROUPS } from "./src/app/api/activity/utils.ts";
			export { buildMcpAgentPrompt } from "./src/components/settings/mcp-agent-instructions-utils.ts";
			export { permissionLabelKey } from "./src/components/settings/api-keys-settings-utils.ts";
			export { POST as retryWebhook } from "./src/app/api/webhooks/[id]/deliveries/[deliveryId]/retry/route.ts";
		`,
		resolveDir: root,
		sourcefile: "integrations-api-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node24",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	alias: { "next/server": "next/server.js", "next/navigation": "next/navigation.js", "cloudflare:workers": "./server/runtime/cloudflare-workers.ts" },
	logLevel: "silent",
	plugins: [{ name: "session-cookie", setup(builder) {
		builder.onResolve({ filter: /^next\/headers$/ }, () => ({ path: "next/headers", namespace: "mock" }));
		builder.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ loader: "js", contents: `
			export const cookies = async () => ({ get: (name) => globalThis.__testCookies?.[name] ? { value: globalThis.__testCookies[name] } : undefined });
			export const headers = async () => new Headers();
		` }));
	} }],
});
const app = await import(pathToFileURL(join(directory, "entry.mjs")).href);

const ORIGIN = "https://mail.one.test";
const MAIL_SCOPES = ["mcp:read", "mcp:draft", "mcp:organize", "mcp:request-send", "mcp:calendar-read", "mcp:calendar-write", "mcp:send", "mcp:campaigns"];

async function fixture(t) {
	const database = new app.SqliteDatabase(":memory:");
	t.after(() => database.db.close());
	await app.applyMigrations(database, join(root, "drizzle/migrations"));
	database.db.exec(`
		INSERT INTO license_settings (id, instance_id, plan, state, features, updated_at) VALUES ('default', 'test-instance', 'team', 'active', '[]', 1);
		INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, created_by_user_id, calendar_enabled, created_at) VALUES
			('owner', 'owner@one.test', 'hash', 'Owner', 'admin', 1, NULL, 1, 1),
			('admin2', 'second@one.test', 'hash', 'Second', 'admin', 0, 'owner', 1, 1),
			('sofia', 'sofia@one.test', 'hash', 'Sofia', 'user', 0, 'owner', 1, 1);
		INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES
			('one', 'owner', 'one.test', 'zone-one', 'active', 1),
			('two', 'owner', 'two.test', 'zone-two', 'active', 1);
		INSERT INTO mailboxes (id, user_id, domain_id, local_part, type, use_all_domains, created_at) VALUES
			('mb-owner', 'owner', 'one', 'owner', 'personal', 0, 1),
			('mb-sofia', 'sofia', 'one', 'sofia', 'personal', 1, 1),
			('mb-support', 'owner', 'one', 'support', 'shared', 0, 1),
			('mb-news', 'owner', 'one', 'news', 'shared', 0, 1);
		INSERT INTO mailbox_aliases (id, mailbox_id, domain_id, local_part, created_at) VALUES ('al-1', 'mb-support', 'two', 'help', 1);
		INSERT INTO mailbox_access (id, mailbox_id, user_id, permission, created_at) VALUES
			('ac-1', 'mb-support', 'sofia', 'send_on_behalf', 1),
			('ac-2', 'mb-news', 'sofia', 'read_only', 1);
	`);
	const queued = [];
	const env = { DB: database, MAILOS_RUNTIME: "node", APP_URL: ORIGIN, INBOUND_WEBHOOK_SECRET: "test-only", OUTBOUND_QUEUE: { send: async (message, options) => { queued.push({ message, options }); } } };
	globalThis.__mailosNodeEnv = env;
	t.after(() => { delete globalThis.__mailosNodeEnv; });
	const user = async (id) => camelUser(database, id);
	const addKey = async (userId, scopes, { mailboxIds, kind = "legacy" } = {}) => {
		const key = await app.generateApiKey();
		database.db.prepare("INSERT INTO api_keys (id, user_id, name, prefix, key_hash, key_sha256, scopes, kind, mailbox_scope_enabled, created_at) VALUES (?, ?, 'Test', ?, ?, ?, ?, ?, ?, 1)")
			.run(key.prefix, userId, key.prefix, key.hash, key.sha256, JSON.stringify(scopes), kind, mailboxIds ? 1 : 0);
		for (const mailboxId of mailboxIds ?? []) database.db.prepare("INSERT INTO mcp_key_mailboxes (key_id, mailbox_id) VALUES (?, ?)").run(key.prefix, mailboxId);
		return key.fullKey;
	};
	const session = (userId) => app.createSession(env, userId);
	return { env, database, db: app.getDb(env), queued, user, addKey, session };
}

function camelUser(database, id) {
	const row = database.db.prepare("SELECT * FROM users WHERE id = ?").get(id);
	return Object.fromEntries(Object.entries(row).map(([key, value]) => {
		const name = key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
		return [name, /^(is|can)[A-Z]|Enabled$|^disabled$/.test(name) ? !!value : value];
	}));
}

const apiRequest = (path, key, body, method = "POST") => new Request(`${ORIGIN}${path}`, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });

async function mcp(env, principal, method, params = {}) {
	const handler = app.createMailOSMcpHandler(env, { keyId: "key-1", ...principal }, ORIGIN, "Bearer test");
	try {
		const response = await handler.fetch(new Request(`${ORIGIN}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
		const text = await response.text();
		return JSON.parse(text.startsWith("{") ? text : text.match(/^data: (.+)$/m)[1]);
	} finally { await handler.close(); }
}
const toolNames = async (env, principal) => ((await mcp(env, principal, "tools/list")).result?.tools ?? []).map((tool) => tool.name).sort();
async function callTool(env, principal, name, args) {
	const { result, error } = await mcp(env, principal, "tools/call", { name, arguments: args });
	assert.equal(error, undefined, JSON.stringify(error));
	return { isError: !!result.isError, value: JSON.parse(result.content[0].text) };
}

function scheduleEmail(database, id, mailboxId, userId) {
	const at = Math.floor(Date.now() / 1000) + 86_400;
	database.db.prepare("INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, subject, text_body, status, created_at) VALUES (?, ?, ?, 'outbound', 'support@one.test', 'x@example.net', 'Later', 'Hi', 'queued', 1)").run(id, userId, mailboxId);
	database.db.prepare("INSERT INTO outbound_jobs (id, user_id, message_id, status, payload, scheduled_at, created_at, updated_at) VALUES (?, ?, ?, 'queued', '{}', ?, 1, 1)").run(`job-${id}`, userId, id, at);
}

test("an MCP key is offered only the tools it can use", async (t) => {
	const { env, user } = await fixture(t);
	const principal = { user: await user("sofia"), mailboxIds: ["mb-sofia"] };
	assert.deepEqual(await toolNames(env, { ...principal, scopes: ["mcp:read"] }), ["get_email", "get_scheduled_send", "get_thread", "list_emails", "list_mailboxes", "search_emails"]);
	assert.deepEqual(await toolNames(env, { ...principal, scopes: ["mcp:calendar-read"] }), ["find_free_time", "get_calendars", "get_event", "get_schedule", "search_events"]);
	assert.deepEqual(await toolNames(env, { ...principal, scopes: ["mcp:request-send"] }), ["get_send_request", "request_send"]);
	assert.deepEqual(await toolNames(env, { ...principal, scopes: ["mcp:send"] }), ["reschedule_send", "send_draft", "send_email"]);
	assert.ok((await toolNames(env, { ...principal, scopes: MAIL_SCOPES })).length >= 30);
});

test("every MCP tool call writes exactly one log line, without mail content", async (t) => {
	const { env, user } = await fixture(t);
	const principal = { user: await user("sofia"), mailboxIds: ["mb-sofia"], scopes: MAIL_SCOPES };
	const lines = [];
	t.mock.method(console, "info", (line) => lines.push(line));
	await callTool(env, principal, "list_mailboxes", {});
	await callTool(env, principal, "search_emails", { mailboxId: "mb-sofia", query: "very private words" });
	await callTool(env, principal, "update_draft", { mailboxId: "mb-sofia", draftId: "none", expectedRevision: 1, subject: "Secret subject" });
	await callTool(env, principal, "list_campaigns", {});
	await callTool(env, principal, "get_schedule", { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" });
	const logged = lines.filter((line) => String(line).includes('"audit":"mcp"')).map((line) => JSON.parse(line));
	assert.deepEqual(logged.map((entry) => entry.tool), ["list_mailboxes", "search_emails", "update_draft", "list_campaigns", "get_schedule"]);
	assert.ok(logged.every((entry) => entry.userId === "sofia" && entry.keyId === "key-1"));
	assert.equal(logged[1].mailboxId, "mb-sofia");
	assert.doesNotMatch(lines.join("\n"), /private words|Secret subject/);
});

test("reschedule_send wakes the queue at the new time, and both scheduled-send tools need send permission", async (t) => {
	const { env, database, queued, user } = await fixture(t);
	const principal = { user: await user("sofia"), mailboxIds: ["mb-support", "mb-news"], scopes: MAIL_SCOPES };
	scheduleEmail(database, "m-support", "mb-support", "owner");
	scheduleEmail(database, "m-news", "mb-news", "owner");
	const when = new Date(Date.now() + 600_000).toISOString();

	for (const [tool, args] of [["reschedule_send", { scheduledAt: when }], ["cancel_scheduled_send", {}]]) {
		const refused = await callTool(env, principal, tool, { mailboxId: "mb-news", messageId: "m-news", ...args });
		assert.ok(refused.isError);
		assert.match(refused.value.error, /cannot change scheduled sends/);
	}
	assert.equal(database.db.prepare("SELECT status FROM messages WHERE id = 'm-news'").get().status, "queued");
	assert.equal(queued.length, 0);

	const moved = await callTool(env, principal, "reschedule_send", { mailboxId: "mb-support", messageId: "m-support", scheduledAt: when });
	assert.equal(moved.isError, false);
	assert.equal(queued.length, 1);
	assert.deepEqual(queued[0].message, { kind: "email.scheduled", jobId: "job-m-support", messageId: "m-support", scheduledAt: when });
	assert.ok(queued[0].options.delaySeconds > 500 && queued[0].options.delaySeconds <= 600);
	assert.equal((await callTool(env, principal, "cancel_scheduled_send", { mailboxId: "mb-support", messageId: "m-support" })).value.status, "cancelled");
});

test("calendar changes wait for approval behind a full link", async (t) => {
	const { env, user } = await fixture(t);
	const principal = { user: await user("sofia"), mailboxIds: [], scopes: ["mcp:calendar-write"] };
	const { value } = await callTool(env, principal, "delete_events", { eventIds: ["event-1"] });
	assert.equal(value.status, "confirmation_required");
	assert.ok(value.reviewUrl.startsWith(`${ORIGIN}/agent/calendar-review?token=`), value.reviewUrl);
});

test("the API finds the sending mailbox from the from address", async (t) => {
	const { env, db, user, addKey } = await fixture(t);
	const sofia = { user: await user("sofia"), mailboxIds: null };
	assert.equal(await app.findSendMailboxId(db, sofia, "Sofia <Sofia@One.test>"), "mb-sofia");
	assert.equal(await app.findSendMailboxId(db, sofia, "sofia@two.test"), "mb-sofia", "an address on another domain of the mailbox");
	assert.equal(await app.findSendMailboxId(db, sofia, "help@two.test"), "mb-support", "an alias of a shared mailbox");
	assert.equal(await app.findSendMailboxId(db, sofia, "news@one.test"), null, "reading is not enough to send");
	assert.equal(await app.findSendMailboxId(db, sofia, "owner@one.test"), null, "someone else's mailbox");
	assert.equal(await app.findSendMailboxId(db, { ...sofia, mailboxIds: ["mb-sofia"] }, "support@one.test"), null, "a mailbox the key does not include");

	const message = { to: "x@example.net", subject: "Hi", text: "Hello" };
	const key = await addKey("sofia", ["send"], { mailboxIds: ["mb-sofia"] });
	const unknown = await app.apiSend(apiRequest("/api/v1/send", key, { ...message, from: "support@one.test" }));
	assert.equal(unknown.status, 400);
	assert.match((await unknown.json()).error, /mailboxId/);
	assert.equal((await app.apiSend(apiRequest("/api/v1/send", key, { ...message, from: "support@one.test", mailboxId: "mb-support" }))).status, 404);
	const scheduledAt = new Date(Date.now() + 3_600_000).toISOString();
	const sent = await app.apiSend(apiRequest("/api/v1/send", key, { ...message, from: "sofia@one.test", scheduledAt }));
	const result = await sent.json();
	assert.equal(sent.status, 200, JSON.stringify(result));
	assert.equal(env.DB.db.prepare("SELECT mailbox_id FROM messages WHERE id = ?").get(result.messageId).mailbox_id, "mb-sofia");
});

test("the API never changes an administrator's password", async (t) => {
	const { database, addKey } = await fixture(t);
	const key = await addKey("owner", ["accounts"]);
	const update = (id, body) => app.apiUpdateAccount(apiRequest(`/api/v1/accounts/${id}`, key, body, "PATCH"), { params: Promise.resolve({ id }) });
	const base = { name: "Changed", canManageMailboxes: false, disabled: false };
	for (const id of ["owner", "admin2"]) {
		// Making the administrator an ordinary user in the same request must not get around it.
		for (const role of ["admin", "user"]) {
			const refused = await update(id, { ...base, role, password: "new-password-123" });
			assert.equal(refused.status, 403, await refused.text());
		}
		assert.equal(database.db.prepare("SELECT password_hash FROM users WHERE id = ?").get(id).password_hash, "hash");
	}
	assert.equal((await update("admin2", { ...base, role: "admin" })).status, 200);
	// Nor can it make administrators, or read an administrator's mail by forwarding it.
	assert.equal((await update("sofia", { ...base, role: "admin" })).status, 403);
	for (const id of ["owner", "admin2"]) assert.equal((await update(id, { ...base, role: "admin", forwardingEmail: "copy@example.net" })).status, 403);
	assert.equal(database.db.prepare("SELECT count(*) AS n FROM users WHERE forwarding_email IS NOT NULL").get().n, 0);
});

test("the primary admin's webhooks receive the events of every login, once", async (t) => {
	const { env, database } = await fixture(t);
	const add = database.db.prepare("INSERT INTO webhooks (id, user_id, url, secret, events, enabled, max_attempts, created_at) VALUES (?, ?, 'http://127.0.0.1/hook', 's', ?, 1, 1, 1)");
	add.run("wh-owner", "owner", '["message.inbound"]');
	add.run("wh-admin2", "admin2", '["message.inbound"]');
	const deliveries = () => database.db.prepare("SELECT webhook_id FROM webhook_deliveries ORDER BY created_at").all().map((row) => row.webhook_id);
	await app.dispatchWebhooks(env, "sofia", "message.inbound", { messageId: "m1" });
	assert.deepEqual(deliveries(), ["wh-owner"]);
	await app.dispatchWebhooks(env, "owner", "message.inbound", { messageId: "m2" });
	assert.deepEqual(deliveries(), ["wh-owner", "wh-owner"]);
	await app.dispatchWebhooks(env, "sofia", "message.outbound", { messageId: "m3" });
	assert.equal(deliveries().length, 2);
});

test("list limits stay between one and the maximum", async (t) => {
	for (const [value, expected] of [[null, 50], ["", 50], ["abc", 50], ["-1", 1], ["0", 1], ["2.7", 2], ["500", 100], ["Infinity", 50]]) assert.equal(app.parseListLimit(value, 50, 100), expected, String(value));
	const { database, addKey } = await fixture(t);
	const insert = database.db.prepare("INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, subject, status, created_at) VALUES (?, 'sofia', 'mb-sofia', 'inbound', 'a@example.net', 'sofia@one.test', 's', 'received', ?)");
	for (let index = 0; index < 120; index++) insert.run(`m-${index}`, index);
	const key = await addKey("sofia", ["read"], { mailboxIds: ["mb-sofia"] });
	const count = async (limit) => (await (await app.apiMessages(apiRequest(`/api/v1/messages?limit=${limit}`, key, null, "GET"))).json()).messages.length;
	assert.equal(await count("-1"), 1);
	assert.equal(await count("abc"), 50);
	assert.equal(await count("1000"), 100);
});

test("Activity shows sign-ins by default and other recorded actions on request", async (t) => {
	const { database, session } = await fixture(t);
	const add = database.db.prepare("INSERT INTO audit_logs (id, actor_user_id, target_user_id, mailbox_id, action, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
	add.run("a1", "sofia", "sofia", null, "auth.login", "{}", 1);
	add.run("a2", "sofia", "sofia", null, "auth.passkey_verified", "{}", 2);
	add.run("a3", "owner", "sofia", null, "auth.admin_password_reset", "{}", 3);
	add.run("a4", "sofia", null, "mb-support", "email.send", '{"to":"x@example.net"}', 4);
	add.run("a5", "sofia", null, "mb-support", "email.delete", '{"status":"trash"}', 5);
	const token = await session("owner");
	const ids = async (query) => (await (await app.activity(apiRequest(`/api/activity${query}`, token, null, "GET"))).json()).activities.map((row) => row.id);
	assert.deepEqual(await ids(""), ["a2", "a1"]);
	assert.deepEqual(await ids("?show=toString"), ["a2", "a1"]);
	assert.deepEqual(await ids("?show=security"), ["a3"]);
	assert.deepEqual(await ids("?show=sent"), ["a4"]);
	assert.deepEqual(await ids("?show=mail"), ["a5"]);
	assert.deepEqual(await ids("?show=all"), ["a5", "a4", "a3", "a2", "a1"]);
	assert.deepEqual(await ids("?show=all&limit=-1"), ["a5"]);
	const [sent] = (await (await app.auditLogs(apiRequest("/api/audit-logs?show=sent", token, null, "GET"))).json()).auditLogs;
	assert.equal(`${sent.actorEmail} ${sent.mailboxLocalPart}@${sent.mailboxHostname}`, "sofia@one.test support@one.test");
	assert.equal((await app.activity(apiRequest("/api/activity", await session("admin2"), null, "GET"))).status, 403);
});

test("an admin MCP key cannot be given the website contacts permission", async (t) => {
	const { session } = await fixture(t);
	const token = await session("owner");
	const create = (body) => app.adminCreateKey(apiRequest("/api/admin/api-keys", token, { name: "Site", ...body }));
	assert.equal((await create({ scopes: ["contacts:write"], mcpAllowed: true })).status, 400);
	assert.equal((await create({ scopes: ["contacts:write"], mcpAllowed: false })).status, 200);
	assert.equal((await create({ scopes: ["domains"], mcpAllowed: true })).status, 200);
});

test("a page on another site cannot use the session cookie to send, run campaigns or touch backups", async (t) => {
	const { database, session } = await fixture(t);
	database.db.exec("INSERT INTO webhooks (id, user_id, url, secret, events, enabled, max_attempts, created_at) VALUES ('wh', 'owner', 'http://127.0.0.1/hook', 's', '[]', 1, 1, 1)");
	const token = await session("owner");
	globalThis.__testCookies = { ep_session: token };
	t.after(() => { delete globalThis.__testCookies; });
	const params = { params: Promise.resolve({ id: "wh", deliveryId: "x", messageId: "m" }) };
	const routes = { appSend: "POST", backupSettings: "PUT", runBackup: "POST", restoreBackup: "POST", deleteBackup: "DELETE", createCampaign: "POST", changeCampaign: "PATCH", deleteCampaign: "DELETE", testCampaign: "POST", campaignAssist: "POST", threadAssist: "POST", testWebhook: "POST", retryWebhook: "POST" };
	for (const [name, method] of Object.entries(routes)) {
		const request = (headers) => new Request(`${ORIGIN}/api/x`, { method, headers: { "Content-Type": "application/json", ...headers }, body: method === "DELETE" ? undefined : "{}" });
		const crossSite = await app[name](request({ Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" }), params);
		assert.equal(crossSite.status, 403, name);
		// The same requests from MailOS itself, or from an app with a session token, get past the origin check.
		for (const headers of [{ "Sec-Fetch-Site": "same-origin" }, { Origin: ORIGIN }]) {
			if (name === "runBackup" || name === "testWebhook") continue;
			assert.notEqual((await app[name](request(headers), params)).status, 403, name);
		}
	}
	const bearer = await app.appSend(apiRequest("/api/send", token, {}));
	assert.equal(bearer.status, 400);
});

test("both AI writing helpers are rate limited per login", async (t) => {
	const { env, session } = await fixture(t);
	const keys = [];
	env.AGENT_RATE_LIMIT = { limit: async ({ key }) => { keys.push(key); return { success: false }; } };
	const token = await session("sofia");
	assert.equal((await app.campaignAssist(apiRequest("/api/campaigns/assist", token, { brief: "Hi" }))).status, 429);
	assert.equal((await app.threadAssist(apiRequest("/api/messages/m/assist", token, { kind: "summary" }), { params: Promise.resolve({ messageId: "m" }) })).status, 429);
	assert.deepEqual(keys, ["assist:sofia", "assist:sofia"]);
});

test("the instructions copied for an AI app match what the key may do", () => {
	const mailboxes = [{ id: "mb-sofia", address: "sofia@one.test" }];
	const prompt = (scopes) => app.buildMcpAgentPrompt(ORIGIN, { mode: "mail", apiKey: "ep_test", scopes, mailboxes });
	assert.match(prompt(["mcp:send"]), /goes out immediately, without a review/);
	assert.match(prompt(MAIL_SCOPES), /goes out immediately[^]*bulk campaign/);
	assert.doesNotMatch(prompt(MAIL_SCOPES), /ask for a review|cannot send/);
	assert.match(prompt(["mcp:read", "mcp:request-send"]), /ask for a review, and I confirm it in MailOS/);
	assert.match(prompt(["mcp:read"]), /This key cannot send email\./);
	assert.match(prompt(["mcp:calendar-write"]), /saved immediately\. Changes to events and deletions wait until I approve them/);
	assert.match(prompt(["mcp:read"]), /sofia@one\.test = mb-sofia/);
	assert.match(app.buildMcpAgentPrompt(ORIGIN, { mode: "admin", apiKey: "ep_test" }), /cannot read or send mail/);
});

test("every permission a key can have is shown by its name", () => {
	for (const scope of [...MAIL_SCOPES, "read", "send", "calendar:read", "calendar:write", "jmap"]) assert.match(app.permissionLabelKey(scope) ?? "", /^apiKeys\./, scope);
	assert.equal(app.permissionLabelKey("domains"), undefined);
});

test("Activity names every recorded action and says what it was about", () => {
	for (const action of Object.values(app.ACTIVITY_GROUPS).flat()) assert.notEqual(app.getActivityLabel({ action, metadata: null }), action, action);
	assert.equal(app.getActivityLabel({ action: "email.delete", metadata: '{"permanent":true}' }), "Deleted for good");
	assert.equal(app.getActivityLabel({ action: "email.delete", metadata: '{"status":"trash"}' }), "Moved to Trash");
	assert.equal(app.getActivityLabel({ action: "auth.new_one", metadata: "null" }), "auth.new_one");
	assert.deepEqual(app.getActivityDetails({ action: "email.send", metadata: '{"to":"x@example.net"}', actorEmail: "sofia@one.test", targetEmail: null, mailboxLocalPart: "support", mailboxHostname: "one.test" }), ["Mailbox: support@one.test", "To: x@example.net"]);
});

test("the API cannot demote an administrator, which would open the way to setting that person's password", async (t) => {
	const { database, addKey } = await fixture(t);
	const key = await addKey("owner", ["accounts"]);
	const update = (id, body) => app.apiUpdateAccount(apiRequest(`/api/v1/accounts/${id}`, key, body, "PATCH"), { params: Promise.resolve({ id }) });
	const base = { name: "Changed", canManageMailboxes: false, disabled: false };
	assert.equal((await update("admin2", { ...base, role: "user" })).status, 403);
	assert.equal((await update("admin2", { ...base, role: "user", password: "new-password-123" })).status, 403);
	assert.deepEqual({ ...database.db.prepare("SELECT role, password_hash FROM users WHERE id = 'admin2'").get() }, { role: "admin", password_hash: "hash" });
	// Everything else about an administrator, and ordinary users, still work as documented.
	assert.equal((await update("admin2", { ...base, role: "admin", disabled: true })).status, 200);
	assert.equal((await update("owner", { ...base, role: "user" })).status, 200);
	assert.equal(database.db.prepare("SELECT role FROM users WHERE id = 'owner'").get().role, "admin");
	assert.equal((await update("sofia", { ...base, role: "user" })).status, 200);
});

test("the origin check knows a self-hosted server by the address people use", async (t) => {
	const { hasValidSessionMutationOrigin: valid } = app;
	// Next's Node server puts its listening address in request.url, whatever the browser asked for.
	const request = (headers, url = "http://0.0.0.0:3000/api/send") => new Request(url, { method: "POST", headers });
	assert.equal(valid(request({ Origin: "http://192.168.1.5:3000", Host: "192.168.1.5:3000" })), true, "plain http without a proxy");
	assert.equal(valid(request({ Origin: "http://mail.lan", Host: "127.0.0.1:3000", "X-Forwarded-Host": "mail.lan" })), true, "plain http behind a proxy");
	assert.equal(valid(request({ Origin: "https://mail.one.test", Host: "mail.one.test" })), true, "an app without Sec-Fetch-Site behind an https proxy");
	assert.equal(valid(request({ Origin: "https://mail.one.test", Host: "mail.one.test:443" })), true);
	assert.equal(valid(request({ Origin: "https://evil.example", Host: "mail.one.test" })), false);
	assert.equal(valid(request({ Origin: "http://mail.one.test:8080", Host: "mail.one.test" })), false);
	assert.equal(valid(request({ Origin: "null", Host: "mail.one.test" })), false);
	assert.equal(valid(request({ Origin: "https://mail.one.test", Host: "mail.one.test", "Sec-Fetch-Site": "same-site" })), false);
	assert.equal(valid(request({ Host: "mail.one.test" })), false, "no origin at all");
	assert.equal(valid(request({ Origin: "http://mail.one.test", Host: "mail.one.test" }, "https://mail.one.test/api/send")), false, "an http page is not the https app");
	// A proxy that replaces the Host header: the documented APP_URL says which address is ours.
	const rewritten = { Origin: "https://mail.example.com", Host: "127.0.0.1:3000" };
	assert.equal(valid(request(rewritten)), false);
	const before = process.env.APP_URL;
	t.after(() => { if (before === undefined) delete process.env.APP_URL; else process.env.APP_URL = before; });
	process.env.APP_URL = "https://mail.example.com/";
	assert.equal(valid(request(rewritten)), true);
	assert.equal(valid(request({ ...rewritten, Origin: "https://evil.example" })), false);
});

test("finding the sending mailbox stays within D1's query limit for an owner of many mailboxes", async (t) => {
	const { env, database, db, user } = await fixture(t);
	const add = database.db.prepare("INSERT INTO mailboxes (id, user_id, domain_id, local_part, type, use_all_domains, created_at) VALUES (?, 'owner', 'one', ?, 'shared', 1, 1)");
	for (let index = 0; index < 40; index += 1) add.run(`mb-${index}`, `team${index}`);
	const prepare = env.DB.prepare.bind(env.DB);
	let queries = 0;
	env.DB.prepare = (sql) => { queries += 1; return prepare(sql); };
	const owner = { user: await user("owner"), mailboxIds: null };
	assert.equal(await app.findSendMailboxId(db, owner, "help@two.test"), "mb-support");
	assert.equal(await app.findSendMailboxId(db, owner, "team7@two.test"), "mb-7");
	assert.equal(await app.findSendMailboxId(db, owner, "nobody@two.test"), null);
	assert.ok(queries < 40, `${queries} queries for three lookups`);
});

test("a draft sent twice at the same moment goes out once, and a failed one stays a draft", async (t) => {
	const { env, database, user } = await fixture(t);
	const principal = { user: await user("sofia"), scopes: MAIL_SCOPES, mailboxIds: ["mb-sofia"] };
	const addDraft = database.db.prepare("INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, subject, text_body, status, created_at) VALUES (?, 'sofia', 'mb-sofia', 'outbound', ?, 'x@example.net', 'Hi', 'Hi', 'draft', 1)");
	addDraft.run("draft-1", "sofia@one.test");
	const send = (draftId) => callTool(env, principal, "send_draft", { mailboxId: "mb-sofia", draftId, scheduledAt: new Date(Date.now() + 3_600_000).toISOString() });
	const results = await Promise.all([send("draft-1"), send("draft-1")]);
	assert.equal(results.filter((result) => !result.isError).length, 1, JSON.stringify(results));
	assert.equal(database.db.prepare("SELECT count(*) AS total FROM outbound_jobs").get().total, 1);
	addDraft.run("draft-2", "someone-else@one.test");
	assert.equal((await send("draft-2")).isError, true);
	assert.deepEqual({ ...database.db.prepare("SELECT status, trashed_at FROM messages WHERE id = 'draft-2'").get() }, { status: "draft", trashed_at: null });
});

test("a slow webhook does not hold back the others, and a broken one never fails the mail", async (t) => {
	const { env, database } = await fixture(t);
	const add = database.db.prepare("INSERT INTO webhooks (id, user_id, url, secret, events, enabled, max_attempts, created_at) VALUES (?, 'owner', ?, 's', '[\"message.outbound\"]', 1, 3, 1)");
	for (const name of ["a", "b", "c"]) add.run(`wh-${name}`, `https://${name}.example.com/hook`);
	const realFetch = globalThis.fetch;
	t.after(() => { globalThis.fetch = realFetch; });
	let open = 0;
	let most = 0;
	globalThis.fetch = async (url) => {
		if (String(url).startsWith("https://cloudflare-dns.com/")) return Response.json({ Status: 0, Answer: String(url).endsWith("type=A") ? [{ name: "x", type: 1, TTL: 1, data: "93.184.216.34" }] : [] });
		open += 1;
		most = Math.max(most, open);
		await new Promise((done) => setTimeout(done, 50));
		open -= 1;
		if (String(url).includes("//a.")) throw new Error("down");
		return new Response("ok");
	};
	await app.dispatchWebhooks(env, "sofia", "message.outbound", { messageId: "m" });
	assert.equal(most, 3);
	const rows = database.db.prepare("SELECT webhook_id, status FROM webhook_deliveries ORDER BY webhook_id").all().map((row) => `${row.webhook_id}:${row.status}`);
	assert.deepEqual(rows, ["wh-a:retrying", "wh-b:delivered", "wh-c:delivered"]);
});
