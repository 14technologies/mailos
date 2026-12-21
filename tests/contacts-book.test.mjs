import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "node_modules", "mailos-contacts-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

await build({
	entryPoints: {
		utils: join(root, "src/lib/contacts/book-utils.ts"),
		book: join(root, "src/lib/contacts/book.ts"),
		db: join(root, "src/db/index.ts"),
		upsert: join(root, "src/app/api/v1/contacts/upsert/route.ts"),
		ping: join(root, "src/app/api/v1/contacts/ping/route.ts"),
		database: join(root, "server/runtime/sqlite-database.ts"),
		migrate: join(root, "server/runtime/migrate.ts"),
	},
	outdir: outDir,
	outExtension: { ".js": ".mjs" },
	bundle: true,
	splitting: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	external: ["better-sqlite3", "drizzle-orm", "drizzle-orm/*", "pg", "mysql2", "mysql2/*"],
	plugins: [{
		name: "workers-env",
		setup(b) {
			b.onResolve({ filter: /^next\/server$/ }, () => ({ path: "next/server.js", external: true }));
			b.onResolve({ filter: /^cloudflare:/ }, (args) => ({ path: args.path, namespace: "workers-env" }));
			b.onLoad({ filter: /.*/, namespace: "workers-env" }, () => ({ contents: "export const env = globalThis.__contactsTestEnv; export const connect = undefined; export class DurableObject {} export class WorkerEntrypoint {}" }));
		},
	}],
	logLevel: "silent",
});

// The routes read this binding object once; each test puts its own database in it.
const env = {};
globalThis.__contactsTestEnv = env;

const load = (name) => import(pathToFileURL(join(outDir, `${name}.mjs`)).href);
const utils = await load("utils");
const book = await load("book");
const { getDb } = await load("db");
const upsertRoute = await load("upsert");
const pingRoute = await load("ping");
const { SqliteDatabase } = await load("database");
const { applyMigrations } = await load("migrate");

async function createFixture(t) {
	const database = new SqliteDatabase(join(outDir, `${crypto.randomUUID()}.sqlite`));
	t.after(() => database.db.close());
	await applyMigrations(database, join(root, "drizzle/migrations"));
	const now = Math.floor(Date.now() / 1000);
	const addUser = database.db.prepare("INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, 'x', ?, ?)");
	addUser.run("u1", "owner@example.com", "Owner", "admin", now);
	addUser.run("u2", "other@example.com", "Other", "user", now);
	const addKey = (id, userId, scopes) => {
		const secret = `test_${id}_${crypto.randomUUID()}`;
		const hash = createHash("sha256").update(secret).digest("hex");
		database.db.prepare("INSERT INTO api_keys (id, user_id, name, prefix, key_hash, key_sha256, scopes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
			.run(id, userId, id, secret.slice(0, 12), hash, hash, JSON.stringify([scopes]), now);
		return secret;
	};
	for (const key of Object.keys(env)) delete env[key];
	env.DB = database;
	return { raw: database.db, db: getDb(env), addKey };
}

const form = (patch) => ({ email: "ana@example.com", name: "", phone: "", company: "", notes: "", origin: "", tagIds: [], listIds: [], ...patch });
const input = (patch) => ({ email: "ana@example.com", tags: [], lists: [], removeTags: [], removeLists: [], ...patch });
const namesOf = (contact, groups, field) => groups.filter((group) => contact[field].includes(group.id)).map((group) => group.name).sort();

// ---- Pure helpers ----

test("the upsert body is validated and normalised", () => {
	const ok = utils.parseContactUpsert({ email: "  ANA@Example.com ", name: " Ana ", phone: "", company: null, tags: ["Cold lead", "cold  LEAD"], source: "website", extra: 1 });
	assert.equal(ok.ok, true);
	assert.equal(ok.value.email, "ana@example.com");
	assert.equal(ok.value.name, "Ana");
	assert.equal(ok.value.phone, undefined);
	assert.equal(ok.value.company, undefined);
	assert.deepEqual(ok.value.tags, ["Cold lead"]);
	assert.equal(ok.value.origin, "website");
	for (const body of [null, [], "x", {}, { email: "" }, { email: "nope" }, { email: 5 }, { email: "a@b.co", name: 5 }, { email: "a@b.co", tags: "x" }, { email: "a@b.co", tags: [1] }, { email: "a@b.co", tags: ["x".repeat(51)] }, { email: "a@b.co", note: "x".repeat(5001) }, { email: "a@b.co", remove_lists: "Cold leads" }]) {
		const result = utils.parseContactUpsert(body);
		assert.equal(result.ok, false, JSON.stringify(body)?.slice(0, 60));
		assert.equal(typeof result.error, "string");
	}
});

test("a repeated note is added once, but a note that is only part of another is kept", () => {
	const at = new Date("2026-12-22T10:00:00Z");
	const first = utils.appendNote(null, "Order 123", at);
	assert.equal(first, "2026-12-22: Order 123");
	assert.equal(utils.appendNote(first, "Order 123", new Date("2026-12-23T10:00:00Z")), first);
	assert.equal(utils.appendNote(first, "Order 12", at), "2026-12-22: Order 123\n\n2026-12-22: Order 12");
	const long = utils.appendNote(first, "Line one\r\n\r\nLine two", at);
	assert.equal(utils.appendNote(long, "Line one\r\n\r\nLine two", at), long);
	assert.equal(utils.appendNote("kept", "  ", at), "kept");
});

test("labels start with the right chip", () => {
	assert.equal(utils.defaultTagStyle("MailOS customer"), "accent");
	assert.equal(utils.defaultTagStyle("DineOS customer"), "accent");
	assert.equal(utils.defaultTagStyle("Cold lead"), "muted");
	assert.equal(utils.defaultTagStyle("Newsletter"), "default");
});

test("exported cells cannot run as formulas and import back unchanged", () => {
	const record = { email: "a@b.co", name: "=HYPERLINK(1)", phone: "+44 20 7946 0000", company: "-Dash Ltd", labels: ["Cold lead", "VIP"], lists: [], origin: "website", notes: "@cmd", createdAt: "2026-12-22T00:00:00.000Z", updatedAt: null };
	const [header, row] = utils.contactExportGrid([record]);
	assert.equal(row[1], "'=HYPERLINK(1)");
	assert.equal(row[2], "+44 20 7946 0000");
	assert.equal(row[3], "'-Dash Ltd");
	assert.equal(row[7], "'@cmd");
	const cells = Object.fromEntries(header.map((name, index) => [name, row[index]]));
	const back = utils.importRowToContact(cells, utils.guessImportColumns(header, [cells]));
	assert.equal(back.name, record.name);
	assert.equal(back.phone, record.phone);
	assert.equal(back.company, record.company);
	assert.deepEqual(back.labels, record.labels);
});

// ---- Address book ----

test("upserting fills in fields, never clears them, and can be repeated", async (t) => {
	const { db } = await createFixture(t);
	const lead = await book.upsertSavedContact(db, "u1", input({ name: "Ana", phone: "123", tags: ["Cold lead"], lists: ["Cold leads"], origin: "contact form", note: "Asked about pricing" }));
	assert.equal(lead.created, true);
	const order = input({ company: "Acme", tags: ["MailOS customer"], lists: ["Customers"], removeTags: ["cold LEAD"], origin: "store", note: "Order 7", externalId: "42" });
	const paid = await book.upsertSavedContact(db, "u1", order);
	assert.deepEqual(paid, { id: lead.id, created: false });
	const before = await book.getContactView(db, "u1", lead.id);
	assert.equal((await book.upsertSavedContact(db, "u1", order)).created, false);
	const contact = await book.getContactView(db, "u1", lead.id);
	assert.deepEqual(contact, before);
	assert.equal(contact.name, "Ana");
	assert.equal(contact.phone, "123");
	assert.equal(contact.company, "Acme");
	assert.equal(contact.origin, "contact form");
	assert.equal(contact.externalId, "42");
	assert.equal(contact.notes.match(/Order 7/g).length, 1);
	assert.match(contact.notes, /Asked about pricing/);
	assert.deepEqual(namesOf(contact, await book.listTags(db, "u1"), "tagIds"), ["MailOS customer"]);
	assert.deepEqual(namesOf(contact, await book.listLists(db, "u1"), "listIds"), ["Cold leads", "Customers"]);
});

test("a contact can leave lists, without touching other contacts or accounts", async (t) => {
	const { db } = await createFixture(t);
	const lists = async (userId, id) => namesOf(await book.getContactView(db, userId, id), await book.listLists(db, userId), "listIds");
	const ana = await book.upsertSavedContact(db, "u1", input({ lists: ["Cold leads", "News"] }));
	const bo = await book.upsertSavedContact(db, "u1", input({ email: "bo@example.com", lists: ["Cold leads"] }));
	const other = await book.upsertSavedContact(db, "u2", input({ lists: ["Cold leads"] }));
	const order = input({ lists: ["Customers"], removeLists: ["cold  LEADS", "Never made"] });
	await book.upsertSavedContact(db, "u1", order);
	await book.upsertSavedContact(db, "u1", order);
	assert.deepEqual(await lists("u1", ana.id), ["Customers", "News"]);
	assert.deepEqual(await lists("u1", bo.id), ["Cold leads"]);
	assert.deepEqual(await lists("u2", other.id), ["Cold leads"]);
	assert.deepEqual((await book.listLists(db, "u1")).map((list) => list.name), ["Cold leads", "Customers", "News"]);
	await book.upsertSavedContact(db, "u1", input({ lists: ["Customers"], removeLists: ["Customers"] }));
	assert.deepEqual(await lists("u1", ana.id), ["News"]);
});

test("addresses collected from mail stay hidden until they are saved", async (t) => {
	const { db, raw } = await createFixture(t);
	raw.prepare("INSERT INTO contacts (id, user_id, email, display_name, source, created_at) VALUES ('u1:ana@example.com', 'u1', 'ana@example.com', 'Ana', 'inbound', 1)").run();
	assert.equal((await book.listContacts(db, "u1", {})).total, 0);
	assert.equal((await book.listContacts(db, "u1", { scope: "all" })).total, 1);
	assert.equal((await book.upsertSavedContact(db, "u1", input({ tags: ["Cold lead"] }))).created, false);
	const page = await book.listContacts(db, "u1", {});
	assert.equal(page.total, 1);
	assert.equal(page.contacts[0].name, "Ana");
});

test("contacts are found by text, label and list, within one account only", async (t) => {
	const { db } = await createFixture(t);
	await book.upsertSavedContact(db, "u1", input({ name: "Ana 100%", tags: ["VIP"], lists: ["Customers"] }));
	await book.upsertSavedContact(db, "u1", input({ email: "bo@example.com", company: "Acme" }));
	await book.upsertSavedContact(db, "u2", input({ email: "secret@example.com", tags: ["VIP"] }));
	const emails = async (query, userId = "u1") => (await book.listContacts(db, userId, query)).contacts.map((contact) => contact.email).sort();
	const vip = (await book.listTags(db, "u1")).find((tag) => tag.name === "VIP");
	const [customers] = await book.listLists(db, "u1");
	assert.deepEqual(await emails({ search: "ACME" }), ["bo@example.com"]);
	assert.deepEqual(await emails({ search: "100%" }), ["ana@example.com"]);
	assert.deepEqual(await emails({ search: "secret" }), []);
	assert.deepEqual(await emails({ tagId: vip.id }), ["ana@example.com"]);
	assert.deepEqual(await emails({ listId: customers.id }), ["ana@example.com"]);
	assert.deepEqual(await emails({ tagId: vip.id }, "u2"), []);
	assert.equal(await book.contactListCampaignRows(db, "u2", customers.id), null);
	assert.equal(await book.deleteContacts(db, "u2", ["u1:ana@example.com"]), 0);
	await assert.rejects(book.deleteTag(db, "u2", vip.id), { status: 404 });
});

test("changing the email moves the contact, and the old address can be saved again", async (t) => {
	const { db } = await createFixture(t);
	const [tag] = await book.listTags(db, "u1");
	const listId = await book.createList(db, "u1", "Customers");
	const first = await book.saveContactForm(db, "u1", form({ name: "Ana", tagIds: [tag.id], listIds: [listId] }));
	const moved = await book.saveContactForm(db, "u1", form({ email: "ana@new.example", name: "Ana", tagIds: [tag.id], listIds: [listId] }), first.id);
	assert.equal(moved.email, "ana@new.example");
	assert.equal(moved.createdAt, first.createdAt);
	assert.deepEqual([moved.tagIds, moved.listIds], [[tag.id], [listId]]);
	assert.equal(await book.getContactView(db, "u1", first.id), null);
	assert.equal((await book.upsertSavedContact(db, "u1", input({}))).created, true);
	await assert.rejects(book.saveContactForm(db, "u1", form({ email: "ana@example.com" }), moved.id), { status: 409 });
	await assert.rejects(book.saveContactForm(db, "u1", form({})), { status: 409 });
});

test("deleting a blocked contact does not unblock the sender", async (t) => {
	const { db, raw } = await createFixture(t);
	const { id } = await book.upsertSavedContact(db, "u1", input({ note: "private", tags: ["VIP"] }));
	raw.prepare("UPDATE contacts SET blocked = 1 WHERE id = ?").run(id);
	await book.deleteContacts(db, "u1", [id]);
	assert.equal((await book.listContacts(db, "u1", {})).total, 0);
	const row = raw.prepare("SELECT blocked, source, notes FROM contacts WHERE id = ?").get(id);
	assert.deepEqual({ ...row }, { blocked: 1, source: "inbound", notes: null });
});

test("importing adds, updates and merges rows within D1's query limit", async (t) => {
	const { db, raw } = await createFixture(t);
	await book.upsertSavedContact(db, "u1", input({ name: "Ana", phone: "123" }));
	const rows = Array.from({ length: 28 }, (_, index) => ({ email: `p${index}@example.com`, name: `Person ${index}`, labels: ["VIP"], notes: "2026-01-01: Met" }));
	rows.push({ email: "ana@example.com", company: "Acme", labels: [] }, { email: "p0@example.com", phone: "9", labels: ["Press"] });
	assert.equal(rows.length, utils.CONTACT_LIMITS.importRows);
	const options = { labels: ["Cold lead"], lists: ["Fair"] };
	assert.deepEqual(await book.importContacts(db, "u1", rows, options), { created: 28, updated: 2 });

	const tags = await book.listTags(db, "u1");
	const p0 = await book.getContactView(db, "u1", "u1:p0@example.com");
	assert.equal(p0.phone, "9");
	assert.equal(p0.notes, "2026-01-01: Met");
	assert.deepEqual(namesOf(p0, tags, "tagIds"), ["Cold lead", "Press", "VIP"]);
	const ana = await book.getContactView(db, "u1", "u1:ana@example.com");
	assert.deepEqual([ana.name, ana.phone, ana.company], ["Ana", "123", "Acme"]);
	assert.equal((await book.listLists(db, "u1"))[0].count, 29);

	// The dearest case: every row updates a contact that is already there.
	let queries = 0;
	const prepare = env.DB.prepare.bind(env.DB);
	env.DB.prepare = (query) => { queries++; return prepare(query); };
	const again = rows.map((row) => ({ ...row, company: `New ${row.email}` }));
	assert.equal((await book.importContacts(getDb(env), "u1", again, options)).created, 0);
	assert.ok(queries > 0 && queries <= 45, `${queries} queries`);
	assert.equal(raw.prepare("SELECT count(*) AS n FROM contacts").get().n, 29);
});

test("a list becomes campaign rows without blocked contacts", async (t) => {
	const { db, raw } = await createFixture(t);
	await book.upsertSavedContact(db, "u1", input({ name: "Ana Silva", company: "Acme", lists: ["Customers"] }));
	const blocked = await book.upsertSavedContact(db, "u1", input({ email: "no@example.com", lists: ["Customers"] }));
	raw.prepare("UPDATE contacts SET blocked = 1 WHERE id = ?").run(blocked.id);
	const [list] = await book.listLists(db, "u1");
	const { rows } = await book.contactListCampaignRows(db, "u1", list.id);
	assert.deepEqual(rows, [{ Email: "ana@example.com", Name: "Ana Silva", "First name": "Ana", Company: "Acme", Phone: "" }]);
	assert.deepEqual(Object.keys(rows[0]), utils.CAMPAIGN_LIST_COLUMNS);
});

// ---- Website API ----

const url = "https://mail.example.com/api/v1/contacts";
const post = (key, body) => upsertRoute.POST(new Request(`${url}/upsert`, { method: "POST", headers: { ...(key && { authorization: `Bearer ${key}` }), "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }));
const ping = (key) => pingRoute.GET(new Request(`${url}/ping`, { headers: key ? { authorization: `Bearer ${key}` } : {} }));

test("the website API follows its contract", async (t) => {
	const { db, addKey, raw } = await createFixture(t);
	const key = addKey("k1", "u1", "contacts:write");
	const pong = await ping(key);
	assert.equal(pong.status, 200);
	assert.deepEqual(await pong.json(), { ok: true });

	const body = { email: "Ana@Example.com", name: "Ana", tags: ["Cold lead"], lists: ["Cold leads"], source: "website" };
	const created = await post(key, body);
	assert.equal(created.status, 200);
	assert.deepEqual(await created.json(), { id: "u1:ana@example.com", created: true });
	assert.deepEqual(await (await post(key, body)).json(), { id: "u1:ana@example.com", created: false });
	assert.equal((await post(key, { email: "ana@example.com", tags: ["MailOS customer"], remove_tags: ["Cold lead"], lists: ["Customers"], remove_lists: ["Cold leads"] })).status, 200);
	const contact = await book.getContactView(db, "u1", "u1:ana@example.com");
	assert.deepEqual(namesOf(contact, await book.listTags(db, "u1"), "tagIds"), ["MailOS customer"]);

	assert.deepEqual(namesOf(contact, await book.listLists(db, "u1"), "listIds"), ["Customers"]);

	for (const invalid of ["not json", "[]", {}, { email: "nope" }, { email: "a@b.co", lists: "x" }]) {
		const response = await post(key, invalid);
		assert.equal(response.status, 422);
		assert.equal(typeof (await response.json()).error, "string");
	}

	raw.prepare("DELETE FROM api_keys WHERE id = 'k1'").run();
	assert.equal((await ping(key)).status, 401);
});

test("the website API refuses missing, wrong and unsuitable keys", async (t) => {
	const { addKey, raw } = await createFixture(t);
	const keys = [null, "wrong", addKey("k1", "u1", "accounts"), addKey("k2", "u2", "contacts:write")];
	for (const key of keys) {
		assert.equal((await ping(key)).status, 401);
		assert.equal((await post(key, { email: "ana@example.com" })).status, 401);
	}
	assert.equal(raw.prepare("SELECT count(*) AS n FROM contacts").get().n, 0);
});

test("the website API is rate limited and survives a limiter outage", async (t) => {
	const { addKey } = await createFixture(t);
	const key = addKey("k1", "u1", "contacts:write");
	env.AGENT_RATE_LIMIT = { limit: async () => ({ success: false }) };
	const limited = await ping(key);
	assert.equal(limited.status, 429);
	assert.equal(limited.headers.get("retry-after"), "60");
	env.AGENT_RATE_LIMIT = { limit: async () => { throw new Error("down"); } };
	assert.equal((await ping(key)).status, 200);
});
