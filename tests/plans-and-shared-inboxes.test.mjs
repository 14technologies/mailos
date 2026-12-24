import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "plans-shared-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	stdin: {
		contents: `
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
			export { createSession } from "./src/lib/auth/session.ts";
			export { canSendFrom } from "./src/components/mailbox-provider-utils.ts";
			export { getDomainProvisioningError } from "./src/lib/domains/errors.ts";
			export { addDomainForUser } from "./src/lib/domains/service.ts";
			export { applyEmailBranding, hasOutboundEmailLayout } from "./src/lib/branding/email.ts";
			export { getMessageThreadForUser } from "./src/lib/email/thread-view.ts";
			export { getMessageWithBodyForUser } from "./src/lib/email/inbound.ts";
			export { SHARED_INBOX_PERMISSIONS, toSharedInboxPermission } from "./src/app/(admin)/mailboxes/[id]/utils.ts";
			export * as accounts from "./src/app/api/accounts/route.ts";
			export * as account from "./src/app/api/accounts/[id]/route.ts";
			export * as restore from "./src/app/api/accounts/[id]/restore/route.ts";
			export * as mailboxes from "./src/app/api/mailboxes/route.ts";
			export * as access from "./src/app/api/mailboxes/[id]/access/route.ts";
			export * as v1Accounts from "./src/app/api/v1/accounts/route.ts";
			export * as v1Account from "./src/app/api/v1/accounts/[id]/route.ts";
			export * as general from "./src/app/api/admin/general/route.ts";
			export * as agent from "./src/app/api/admin/agent/route.ts";
			export { getDb } from "./src/db/index.ts";
			export { emailSet } from "./src/lib/jmap/emails.ts";
		`,
		resolveDir: root,
		sourcefile: "plans-shared-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node24",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	alias: { "next/headers": "next/headers.js", "next/server": "next/server.js", "cloudflare:workers": "./server/runtime/cloudflare-workers.ts" },
	logLevel: "silent",
});
const app = await import(pathToFileURL(join(directory, "entry.mjs")).href);
const context = id => ({ params: Promise.resolve({ id }) });
const GIB = 1024 ** 3;

async function fixture(t, plan) {
	const database = new app.SqliteDatabase(":memory:");
	t.after(() => database.db.close());
	await app.applyMigrations(database, join(root, "drizzle/migrations"));
	const sql = database.db;
	const apiKey = "mos_plans-test-secret";
	sql.exec(`
		INSERT INTO users (id,email,password_hash,name,role,is_primary_admin,can_manage_users,created_by_user_id,disabled,created_at) VALUES
			('owner','owner@one.test','hash','Olivia Owner','admin',1,1,NULL,0,1),
			('sam','sam@one.test','hash','Sam Seller','user',0,0,'owner',0,1),
			('off','off@one.test','hash','Otto Off','user',0,0,'owner',1,1);
		INSERT INTO domains (id,user_id,hostname,zone_id,status,created_at) VALUES ('one','owner','one.test','zone','active',1);
		INSERT INTO mailboxes (id,user_id,domain_id,local_part,display_name,type,use_all_domains,disabled,created_at) VALUES
			('m-owner','owner','one','owner','Owner','personal',0,0,1),
			('m-sam','sam','one','sam','Sam','personal',0,0,1),
			('m-shared','owner','one','support','Support','shared',0,0,1);
	`);
	sql.prepare("INSERT INTO license_settings (id,instance_id,plan,state,features,seat_limit,updated_at) VALUES ('default','i',?,?,'[]',?,1)")
		.run(plan, plan === "community" ? "inactive" : "active", plan === "pro" ? 10 : null);
	sql.prepare("INSERT INTO api_keys (id,user_id,name,prefix,key_hash,key_sha256,scopes,created_at) VALUES ('k','owner','Test',?,?,?,?,1)")
		.run(apiKey.slice(0, 12), "unused", createHash("sha256").update(apiKey).digest("hex"), JSON.stringify(["accounts"]));
	const env = {
		DB: database, MAILOS_RUNTIME: "node", CF_TOKEN: "test-only",
		BUCKET: { async put() {}, async get() { return null; }, async delete() {} },
		ASSETS: { async fetch() { return new Response(null, { status: 404 }); } },
	};
	globalThis.__mailosNodeEnv = env;
	t.after(() => { delete globalThis.__mailosNodeEnv; });
	t.mock.method(globalThis, "fetch", async () => { throw new Error("tests must not use the network"); });
	const sessions = { owner: await app.createSession(env, "owner"), sam: await app.createSession(env, "sam") };
	const request = (path, method = "GET", body, token = sessions.owner) => new Request(`https://mail.test${path}`, {
		method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
	return { sql, env, request, sessions, apiKey };
}
const details = { name: "Sam Seller", role: "user", disabled: true, canManageMailboxes: false, canManageDomains: false, canManageUsers: false, calendarEnabled: true, driveEnabled: true };
const newAccount = { username: "new", domainId: "one", password: "a-long-password-1", role: "user", useAllDomains: false, aliases: [] };

test("without a license the owner still lists, disables and deletes accounts, but cannot add or enable one", async t => {
	const f = await fixture(t, "community");
	const listed = await (await app.accounts.GET(f.request("/api/accounts"))).json();
	assert.deepEqual([listed.accounts.length, listed.canCreate, listed.seats], [3, false, { limit: 1, used: 2 }]);
	const created = await app.accounts.POST(f.request("/api/accounts", "POST", newAccount));
	assert.deepEqual([created.status, (await created.json()).code], [403, "PLAN_LIMIT"]);
	assert.equal((await app.account.PATCH(f.request("/api/accounts/sam", "PATCH", details), context("sam"))).status, 200);
	assert.equal(f.sql.prepare("SELECT disabled FROM users WHERE id='sam'").get().disabled, 1);
	const enabled = await app.account.PATCH(f.request("/api/accounts/sam", "PATCH", { ...details, disabled: false }), context("sam"));
	assert.deepEqual([enabled.status, (await enabled.json()).code], [403, "PLAN_LIMIT"]);
	assert.equal((await app.accounts.DELETE(f.request("/api/accounts", "DELETE", { ids: ["sam"] }))).status, 200);
	assert.equal((await app.restore.POST(f.request("/api/accounts/sam/restore", "POST"), context("sam"))).status, 403);
	assert.equal((await app.accounts.GET(f.request("/api/accounts", "GET", undefined, f.sessions.sam))).status, 403, "ordinary users stay out");
});

test("the v1 API cannot go past the login limit by enabling a disabled account", async t => {
	const f = await fixture(t, "pro");
	f.sql.exec("UPDATE license_settings SET seat_limit=2");
	const patch = (id, body) => app.v1Account.PATCH(f.request(`/api/v1/accounts/${id}`, "PATCH", body, f.apiKey), context(id));
	const refused = await patch("off", { ...details, name: "Otto Off", disabled: false });
	assert.deepEqual([refused.status, (await refused.json()).code], [403, "PLAN_LIMIT"]);
	assert.equal(f.sql.prepare("SELECT disabled FROM users WHERE id='off'").get().disabled, 1);
	assert.equal((await patch("sam", details)).status, 200, "disabling is always possible");
	assert.equal((await patch("off", { ...details, name: "Otto Off", disabled: false })).status, 200, "a freed login can be used");
	f.sql.exec("UPDATE users SET deleted_at=1, disabled=1 WHERE id='sam'");
	assert.equal((await patch("sam", { ...details, disabled: false })).status, 409);
	f.sql.exec("UPDATE license_settings SET plan='community', state='inactive'");
	assert.equal((await app.v1Accounts.GET(f.request("/api/v1/accounts", "GET", undefined, f.apiKey))).status, 200);
	assert.equal((await app.v1Accounts.POST(f.request("/api/v1/accounts", "POST", newAccount, f.apiKey))).status, 403);
});

test("an admin key stops managing logins when its owner is no longer the primary admin", async t => {
	const f = await fixture(t, "team");
	f.sql.exec("UPDATE users SET is_primary_admin=0, can_manage_users=0 WHERE id='owner'");
	const reset = await app.v1Account.PATCH(f.request("/api/v1/accounts/sam", "PATCH", { ...details, disabled: false, password: "a-new-password-1" }, f.apiKey), context("sam"));
	assert.equal(reset.status, 403);
	assert.equal(f.sql.prepare("SELECT password_hash FROM users WHERE id='sam'").get().password_hash, "hash");
	assert.equal((await app.v1Accounts.POST(f.request("/api/v1/accounts", "POST", newAccount, f.apiKey))).status, 403);
	f.sql.exec("UPDATE users SET can_manage_users=1 WHERE id='owner'");
	assert.equal((await app.v1Account.PATCH(f.request("/api/v1/accounts/sam", "PATCH", details, f.apiKey), context("sam"))).status, 200);
});

test("mailbox and domain limits carry the code the See plans link needs", async t => {
	const f = await fixture(t, "community");
	const shared = await app.mailboxes.POST(f.request("/api/mailboxes", "POST", { type: "shared", domainId: "one", localPart: "team", displayName: "Team" }));
	assert.deepEqual([shared.status, (await shared.json()).code], [403, "PLAN_LIMIT"]);
	const error = await app.addDomainForUser(f.env, "owner", "two.test", { skipDns: true }).then(() => null, (cause) => cause);
	const answer = app.getDomainProvisioningError(error, "Failed");
	assert.deepEqual([answer.code, answer.status], ["PLAN_LIMIT", 403]);
	assert.match(answer.message, /Admin → Licenses/);
});

test("a shared inbox member gets the chosen permission and it can be changed", async t => {
	const f = await fixture(t, "team");
	assert.deepEqual(app.SHARED_INBOX_PERMISSIONS.map((item) => item.value), ["read_only", "send_as", "full_access"]);
	assert.equal(app.toSharedInboxPermission("send_on_behalf"), "send_as");
	const grant = (permission) => app.access.POST(f.request("/api/mailboxes/m-shared/access", "POST", { userId: "sam", permission }), context("m-shared"));
	const mine = async () => (await (await app.mailboxes.GET(f.request("/api/mailboxes", "GET", undefined, f.sessions.sam))).json()).mailboxes;
	assert.equal((await grant("send_as")).status, 200);
	assert.deepEqual((await mine()).filter(app.canSendFrom).map((item) => item.id).sort(), ["m-sam", "m-shared"]);
	assert.equal((await grant("read_only")).status, 200);
	assert.equal(f.sql.prepare("SELECT count(*) AS total FROM mailbox_access").get().total, 1);
	assert.equal((await mine()).length, 2, "it can still be read");
	assert.deepEqual((await mine()).filter(app.canSendFrom).map((item) => item.id), ["m-sam"], "and is not offered as From");
});

test("a member who can read and send cannot move or delete shared mail through a mail app", async t => {
	const f = await fixture(t, "team");
	const message = f.sql.prepare("INSERT INTO messages (id,user_id,mailbox_id,direction,from_addr,to_addr,status,read,starred,created_at) VALUES (?,?,'m-shared',?,'a@example.org','support@one.test',?,0,0,1)");
	message.run("new", "owner", "inbound", "received");
	message.run("binned", "owner", "inbound", "trash");
	message.run("my-draft", "sam", "outbound", "draft");
	message.run("their-draft", "owner", "outbound", "draft");
	const user = { id: "sam", email: "sam@one.test", role: "user" };
	const emailSet = async (args) => app.emailSet({ env: f.env, db: app.getDb(f.env), auth: { userId: "sam", email: user.email, scopes: ["jmap"], mailboxIds: null, user }, accountId: "sam", origin: "https://mail.test", createdIds: {}, memo: null }, args);
	const status = (id) => f.sql.prepare("SELECT status FROM messages WHERE id=?").get(id)?.status;
	const grant = (permission) => app.access.POST(f.request("/api/mailboxes/m-shared/access", "POST", { userId: "sam", permission }), context("m-shared"));
	await grant("send_as");
	const moved = await emailSet({ update: { new: { mailboxIds: { "m-shared~trash": true } }, binned: { "keywords/$seen": true } }, destroy: ["binned", "their-draft", "my-draft"] });
	assert.equal(moved.notUpdated.new?.type, "forbidden");
	assert.equal(moved.updated.binned, null, "marking as read is part of reading");
	assert.deepEqual([moved.notDestroyed.binned?.type, moved.notDestroyed["their-draft"]?.type], ["forbidden", "forbidden"]);
	assert.deepEqual(moved.destroyed, ["my-draft"], "their own draft is theirs to discard");
	assert.deepEqual(["new", "binned", "their-draft", "my-draft"].map(status), ["received", "trash", "draft", undefined]);
	await grant("full_access");
	const full = await emailSet({ update: { new: { mailboxIds: { "m-shared~trash": true } } }, destroy: ["binned"] });
	assert.deepEqual([full.destroyed, status("new"), status("binned")], [["binned"], "trash", undefined]);
});

test("mail sent from a shared inbox names the person who sent it", async t => {
	const f = await fixture(t, "team");
	const message = f.sql.prepare("INSERT INTO messages (id,user_id,mailbox_id,direction,from_addr,to_addr,status,read,starred,thread_id,created_at) VALUES (?,?,?,?,?,?,?,1,0,'thread',?)");
	message.run("in", "owner", "m-shared", "inbound", "guest@example.org", "support@one.test", "received", 1);
	message.run("reply", "sam", "m-shared", "outbound", "support@one.test", "guest@example.org", "sent", 2);
	message.run("auto", "owner", "m-shared", "outbound", "support@one.test", "guest@example.org", "sent", 3);
	message.run("imported", "owner", "m-shared", "outbound", "support@one.test", "guest@example.org", "sent", 4);
	message.run("private", "sam", "m-sam", "outbound", "sam@one.test", "guest@example.org", "sent", 5);
	const job = f.sql.prepare("INSERT INTO outbound_jobs (id,user_id,message_id,status,payload,created_at,updated_at) VALUES (?,?,?,'sent',?,1,1)");
	job.run("j1", "sam", "reply", JSON.stringify({ text: 'about "Auto-Submitted":"auto-replied" headers' }));
	job.run("j2", "owner", "auto", JSON.stringify({ headers: { "Auto-Submitted": "auto-replied" } }));
	job.run("j3", "sam", "private", "{}");
	const user = { id: "owner", email: "owner@one.test", role: "admin", isPrimaryAdmin: true };
	const thread = await app.getMessageThreadForUser(f.env, user, "in");
	assert.deepEqual(thread.messages.map((item) => [item.id, item.sentByName]), [["in", null], ["reply", "Sam Seller"], ["auto", null], ["imported", null]]);
	assert.equal((await app.getMessageWithBodyForUser(f.env, user, "reply")).message.sentByName, "Sam Seller");
	assert.equal((await app.getMessageWithBodyForUser(f.env, user, "private")).message.sentByName, null);
});

test("the Drive setting never reads as unlimited and cannot exceed the plan", async t => {
	const f = await fixture(t, "pro");
	const read = async () => (await app.general.GET(f.request("/api/admin/general"))).json();
	const save = async (driveStorageLimitGb) => (await app.general.PUT(f.request("/api/admin/general", "PUT", { driveStorageLimitGb }))).json();
	assert.deepEqual([(await read()).driveStorageLimitGb, (await read()).drivePlanLimitGb], [null, 25]);
	assert.equal((await save(5)).driveStorageLimitGb, 5);
	assert.equal(f.sql.prepare("SELECT drive_storage_limit_bytes AS bytes FROM app_settings").get().bytes, 5 * GIB);
	assert.equal((await save(400)).driveStorageLimitGb, null);
	assert.equal(f.sql.prepare("SELECT drive_storage_limit_bytes AS bytes FROM app_settings").get().bytes, null);
});

test("the agent settings say when the plan does not include the assistant", async t => {
	const f = await fixture(t, "community");
	assert.equal((await (await app.agent.GET(f.request("/api/admin/agent"))).json()).licensed, false);
	const refused = await app.agent.PUT(f.request("/api/admin/agent", "PUT", { enabled: true }));
	assert.deepEqual([refused.status, (await refused.json()).code], [403, "PLAN_LIMIT"]);
	f.sql.exec("UPDATE license_settings SET plan='pro', state='active'");
	assert.equal((await (await app.agent.GET(f.request("/api/admin/agent"))).json()).licensed, true);
});

test("the company email layout stops when the plan ends and comes back with it", async t => {
	const f = await fixture(t, "pro");
	f.sql.prepare("INSERT INTO app_settings (id,email_branding,updated_at) VALUES ('default',?,1) ON CONFLICT(id) DO UPDATE SET email_branding=excluded.email_branding")
		.run(JSON.stringify({ applyToSystem: true, applyToOutbound: true, templateHtml: "<div>ACME LAYOUT {{content}}</div>" }));
	const wrap = async (kind) => (await app.applyEmailBranding(f.env, kind, { html: "<p>Hello</p>" }, "Acme")).html;
	assert.equal(await app.hasOutboundEmailLayout(f.env), true);
	assert.match(await wrap("outbound"), /ACME LAYOUT/);
	f.sql.exec("UPDATE license_settings SET state='expired'");
	assert.equal(await app.hasOutboundEmailLayout(f.env), false);
	assert.equal(await wrap("outbound"), "<p>Hello</p>");
	assert.doesNotMatch(await wrap("system"), /ACME LAYOUT/);
	f.sql.exec("UPDATE license_settings SET state='active'");
	assert.match(await wrap("system"), /ACME LAYOUT/);
});
