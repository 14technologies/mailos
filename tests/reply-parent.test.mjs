import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "reply-parent-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	stdin: {
		contents: `
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
			export { getDb } from "./src/db/index.ts";
			export { findReplyParent } from "./src/lib/email/threading.ts";
		`,
		resolveDir: root,
		sourcefile: "reply-parent-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true, platform: "node", format: "esm", target: "node24", tsconfig: join(root, "tsconfig.json"), packages: "external",
	alias: { "next/headers": "next/headers.js", "next/server": "next/server.js", "cloudflare:workers": "./server/runtime/cloudflare-workers.ts" },
	logLevel: "silent",
});
const { SqliteDatabase, applyMigrations, getDb, findReplyParent } = await import(pathToFileURL(join(directory, "entry.mjs")).href);

test("a reply joins the conversation of the email it answers, however that email is named", async (t) => {
	const database = new SqliteDatabase(":memory:");
	t.after(() => database.db.close());
	await applyMigrations(database, join(root, "drizzle/migrations"));
	database.db.exec("PRAGMA foreign_keys = OFF");
	const add = database.db.prepare("INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, status, provider_message_id, message_references, thread_id, created_at) VALUES (?, 'u', ?, ?, 'a@x', 'b@x', ?, ?, ?, ?, ?)".replace("message_references", REFERENCES(database)));
	add.run("msg_1", "mine", "inbound", "received", "<one@x>", null, "thread-1", 1);
	add.run("msg_2", "mine", "inbound", "received", "two@x", "one@x", "thread-1", 2);
	add.run("msg_3", "mine", "outbound", "draft", null, null, "thread-1", 3);
	add.run("msg_9", "other", "inbound", "received", "nine@x", null, "thread-9", 4);
	const db = getDb({ DB: database, MAILOS_RUNTIME: "node" });

	assert.deepEqual(await findReplyParent(db, "mine", { inReplyTo: "<one@x>" }), { inReplyTo: "one@x", references: ["one@x"], threadId: "thread-1" });
	assert.deepEqual(await findReplyParent(db, "mine", { inReplyTo: "msg_2" }), { inReplyTo: "two@x", references: ["one@x", "two@x"], threadId: "thread-1" });
	// Only the conversation is known: its newest real email, never a draft.
	assert.equal((await findReplyParent(db, "mine", { threadId: "thread-1" })).inReplyTo, "two@x");
	// Another mailbox stays out of reach.
	assert.equal(await findReplyParent(db, "mine", { inReplyTo: "nine@x" }), null);
	assert.equal(await findReplyParent(db, "mine", { threadId: "thread-9" }), null);
	assert.equal(await findReplyParent(db, "mine", {}), null);

	// One email sent to two addresses of the mailbox is stored twice: the copy being answered decides.
	add.run("copy_1", "mine", "inbound", "received", "<twice@x>", null, "twice@x", 5);
	add.run("copy_2", "mine", "inbound", "received", "<twice@x>", null, "thr_2", 6);
	add.run("copy_3", "mine", "inbound", "trash", "<twice@x>", null, "thr_3", 7);
	const conversation = async (reply) => (await findReplyParent(db, "mine", { inReplyTo: "twice@x", ...reply })).threadId;
	assert.equal(await conversation({ threadId: "twice@x" }), "twice@x");
	assert.equal(await conversation({ threadId: "thr_2" }), "thr_2");
	// An id that is gone falls back to the newest copy that was not thrown away.
	assert.equal(await conversation({ threadId: "gone" }), "thr_2");
});

function REFERENCES(database) {
	return database.db.prepare("SELECT name FROM pragma_table_info('messages') WHERE name LIKE '%references%'").get().name.replace(/^/, '"').concat('"');
}
