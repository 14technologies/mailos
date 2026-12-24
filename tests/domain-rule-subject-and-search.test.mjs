import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-rules-search-"));

await build({
	stdin: {
		contents: `
			export { resolveInboundAddress } from "./src/lib/email/routing.ts";
			export { getAccountForwardingDestination } from "./src/lib/email/account-forwarding.ts";
			export { resolveIncomingMail } from "./src/lib/email/incoming.ts";
			export { buildSearchConditions } from "./src/lib/search/conditions.ts";
			export { parseSearchQuery, setSearchAllFolders } from "./src/lib/search/query-utils.ts";
			export { getDb } from "./src/db/index.ts";
			export { messages } from "./src/db/schema/index.ts";
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
		`,
		resolveDir: root,
		sourcefile: "rules-search-test-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	alias: { "@": join(root, "src") },
	plugins: [{
		name: "allow-forwarding",
		setup(builder) {
			builder.onResolve({ filter: /^@\/lib\/licenses\/service$/ }, (args) => ({ path: args.path, namespace: "license" }));
			builder.onLoad({ filter: /.*/, namespace: "license" }, () => ({ contents: "export const getLicenseEntitlements = async () => ({ canForwardEmail: true });", loader: "js" }));
		},
	}],
	logLevel: "silent",
});
const app = await import(pathToFileURL(join(directory, "entry.mjs")).href);

const database = new app.SqliteDatabase(join(directory, "test.sqlite"));
after(() => {
	database.db.close();
	rmSync(directory, { recursive: true, force: true });
});
await app.applyMigrations(database, join(root, "drizzle/migrations"));
const raw = database.db;
const env = { DB: database };
const db = app.getDb(env);
raw.exec(`
	INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u1', 'kevin@example.com', 'Kevin', 'x', 0);
	INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES ('d1', 'u1', 'example.com', 'zone', 'active', 0);
	INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES ('mb1', 'u1', 'd1', 'kevin', 0), ('mb2', 'u1', 'd1', 'billing', 0);
`);
const addRule = (id, field, value, action, mailboxId = null, priority = 0) => raw.prepare(
	"INSERT INTO routing_rules (id, user_id, domain_id, scope, pattern, match_field, match_operator, match_value, action, mailbox_id, priority, created_at) VALUES (?, 'u1', 'd1', 'domain', ?, ?, 'contains', ?, ?, ?, ?, 0)",
).run(id, value, field, value, action, mailboxId, priority);

test("domain rules on the subject work, also when the header is encoded", async () => {
	addRule("block", "title", "gewinn für dich", "reject");
	addRule("invoices", "title", "invoice", "store", "mb2");
	const resolve = (to, subject) => app.resolveInboundAddress(db, to, "sender@example.org", { subject });
	assert.equal((await resolve("kevin@example.com", "Ihr Gewinn für dich")).action, "reject");
	assert.equal((await resolve("kevin@example.com", "=?UTF-8?B?R2V3aW5uIGbDvHIgZGljaA==?=")).action, "reject");
	assert.equal((await resolve("kevin@example.com", "=?utf-8?Q?Ihr_Gewinn?=\r\n =?utf-8?Q?_f=C3=BCr_dich?=")).action, "reject");
	assert.equal((await resolve("kevin@example.com", "Hello")).mailbox.mailboxId, "mb1");
	assert.equal((await resolve("anyone@example.com", "Your invoice 12")).mailbox.mailboxId, "mb2");
	assert.equal(await resolve("anyone@example.com", "Hello"), null);
	assert.equal(await resolve("anyone@example.com", null), null);
});

test("every receiving path passes the subject on", async () => {
	const decision = await app.resolveIncomingMail(env, "sender@example.org", "kevin@example.com", { subject: "Gewinn für dich" });
	assert.equal(decision.action, "reject");
	raw.prepare("UPDATE users SET forwarding_email = 'owner@elsewhere.test' WHERE id = 'u1'").run();
	const to = "anyone@example.com";
	assert.equal(await app.getAccountForwardingDestination(env, to), null, "no mailbox without a matching rule");
	assert.equal(await app.getAccountForwardingDestination(env, to, { from: "sender@example.org", subject: "Your invoice 12" }), "owner@elsewhere.test");
});

test("old rules on the body stay harmless", async () => {
	addRule("old-body", "content", "hello", "reject", null, 100);
	assert.equal((await app.resolveInboundAddress(db, "kevin@example.com", "sender@example.org", { subject: "hello" })).mailbox.mailboxId, "mb1");
});

const addMessage = (id, from, subject, text, cc = null) => raw.prepare(
	"INSERT INTO messages (id, mailbox_id, user_id, direction, from_addr, to_addr, cc_addr, subject, text_body, status, created_at) VALUES (?, 'mb1', 'u1', 'inbound', ?, 'kevin@example.com', ?, ?, ?, 'received', 0)",
).run(id, from, cc, subject, text);
addMessage("maya", "Maya Chen <maya.chen@acme.test>", "Quarterly invoice", "Please find it attached.");
addMessage("sam", "sam@acme-labs.test", "Lunch", "Pizza on Friday?");
addMessage("news", "news@shop.test", "Weekly newsletter", "New shoes");

const search = async (query) => (await db.select({ id: app.messages.id }).from(app.messages).where(app.buildSearchConditions(query)[0])).map((row) => row.id).sort();

test("a partly typed address finds the message", async () => {
	for (const query of ["maya.chen@ac", "maya.ch", "from:maya.chen@acm", "maya.chen@acme.test", "from:chen@"]) assert.deepEqual(await search(query), ["maya"], query);
	// A quoted phrase still means whole words.
	assert.deepEqual(await search('"maya ch"'), []);
	assert.deepEqual(await search('"maya chen"'), ["maya"]);
});

test("a search with only excluded words returns everything else", async () => {
	assert.deepEqual(await search("-newsletter"), ["maya", "sam"]);
	assert.deepEqual(await search("-newsletter -pizza"), ["maya"]);
	assert.deepEqual(await search('-"weekly newsletter"'), ["maya", "sam"]);
	assert.deepEqual(await search("from:acme -invoice"), ["sam"]);
	assert.deepEqual(await search("test -maya"), ["news", "sam"]);
});

test("in:all is read as an operator and can be switched on and off", () => {
	assert.equal(app.parseSearchQuery("in:all invoice").allFolders, true);
	assert.equal(app.parseSearchQuery("invoice in:anywhere").text, "invoice");
	assert.equal(app.parseSearchQuery("in:allowed invoice").allFolders, undefined);
	assert.equal(app.setSearchAllFolders("from:maya invoice", true), "from:maya invoice in:all");
	assert.equal(app.setSearchAllFolders("from:maya in:all invoice", true), "from:maya invoice in:all");
	assert.equal(app.setSearchAllFolders("from:maya invoice in:all", false), "from:maya invoice");
});
