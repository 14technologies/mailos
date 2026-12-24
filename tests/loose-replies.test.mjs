import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "loose-replies-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	stdin: {
		contents: `
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
			export { getDb } from "./src/db/index.ts";
			export { resolveThreadId } from "./src/lib/email/threading.ts";
			export { joinLooseReplies } from "./src/lib/email/loose-replies.ts";
			export { getMessageThreadForUser } from "./src/lib/email/thread-view.ts";
			export { answersSubject, baseSubject } from "./src/lib/email/reply-subject.ts";
		`,
		resolveDir: root,
		sourcefile: "loose-replies-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true, platform: "node", format: "esm", target: "node24", tsconfig: join(root, "tsconfig.json"), packages: "external",
	alias: { "next/headers": "next/headers.js", "next/server": "next/server.js", "cloudflare:workers": "./server/runtime/cloudflare-workers.ts" },
	logLevel: "silent",
});
const { SqliteDatabase, applyMigrations, getDb, resolveThreadId, joinLooseReplies, getMessageThreadForUser, answersSubject, baseSubject } = await import(pathToFileURL(join(directory, "entry.mjs")).href);

const NOW = new Date("2026-12-25T10:00:00Z");
const ago = (days) => Math.floor(NOW.getTime() / 1000) - days * 86400;

async function open(t) {
	const database = new SqliteDatabase(":memory:");
	t.after(() => database.db.close());
	await applyMigrations(database, join(root, "drizzle/migrations"));
	database.db.exec("PRAGMA foreign_keys = OFF");
	const insert = database.db.prepare("INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, subject, status, provider_message_id, in_reply_to, thread_id, created_at) VALUES (?, 'u', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
	const add = (id, row) => insert.run(id, row.mailbox ?? "mine", row.direction, row.from, row.to, row.subject, row.status ?? (row.direction === "outbound" ? "sent" : "received"), `<${id}@own>`, row.inReplyTo ?? null, row.thread, row.at);
	return { env: { DB: database, MAILOS_RUNTIME: "node" }, sql: (text) => database.db.exec(text), add, thread: (id) => database.db.prepare("SELECT thread_id AS t FROM messages WHERE id = ?").get(id).t };
}

test("subjects match across reply prefixes and automatic replies, not across different topics", () => {
	assert.equal(baseSubject("RE: Re:  Fwd: Quote for  the sign"), "quote for the sign");
	assert.equal(baseSubject("AW: Angebot"), "angebot");
	assert.ok(answersSubject("Re: Quote for the sign", "Quote for the sign"));
	assert.ok(answersSubject("Automatic reply: Quote for the sign", "Quote for the sign"));
	assert.ok(!answersSubject("Re: Quote for the sign, part 2", "Quote for the sign"));
	assert.ok(!answersSubject("Note: hi", "hi"));
	assert.ok(!answersSubject("Re:", "Re:"));
	assert.ok(!answersSubject(null, "Quote"));
});

test("a reply naming an id the sending service made up joins the email that was sent", async (t) => {
	const { env, add } = await open(t);
	add("old", { direction: "outbound", from: "me@own", to: "Ann <ann@x.org>", subject: "Video interview", thread: "t-old", at: ago(9) });
	add("new", { direction: "outbound", from: "me@own", to: "ann@x.org", subject: "Video interview", thread: "t-new", at: ago(3) });
	add("later", { direction: "outbound", from: "me@own", to: "ann@x.org", subject: "Video interview", thread: "t-later", at: ago(0) });
	add("draft", { direction: "outbound", from: "me@own", to: "ann@x.org", subject: "Video interview", status: "draft", thread: "t-draft", at: ago(2) });
	add("theirs", { mailbox: "other", direction: "outbound", from: "you@own", to: "ann@x.org", subject: "Video interview", thread: "t-other", at: ago(2) });
	const reply = (extra) => resolveThreadId(getDb(env), { mailboxId: "mine", messageId: "<r@x.org>", inReplyTo: "<abc@amazonses.com>", senderAddress: "ann@x.org", subject: "Re: Video interview", receivedAt: new Date(ago(1) * 1000), ...extra });

	assert.equal(await reply({}), "t-new");
	// A stranger, an address that only contains hers, another subject, and mail that answers nothing start their own.
	assert.equal(await reply({ senderAddress: "bob@x.org" }), "r@x.org");
	assert.equal(await reply({ senderAddress: "nn@x.org" }), "r@x.org");
	assert.equal(await reply({ subject: "Re: Something else" }), "r@x.org");
	assert.equal(await reply({ inReplyTo: null }), "r@x.org");
	// The id itself still decides when it is known.
	assert.equal(await reply({ inReplyTo: "<old@own>" }), "t-old");
});

test("a conversation that opens with a reply is joined once, with what followed, and others stay", async (t) => {
	const { env, add, thread } = await open(t);
	add("sent", { direction: "outbound", from: "me@own", to: "ann@x.org", subject: "Offer", thread: "t-sent", at: ago(5) });
	add("loose", { direction: "inbound", from: "Ann <ann@x.org>", to: "me@own", subject: "Re: Offer", inReplyTo: "<x@amazonses.com>", thread: "loose@own", at: ago(4) });
	add("spam", { direction: "inbound", from: "ann@x.org", to: "me@own", subject: "Re: Offer", inReplyTo: "<y@amazonses.com>", status: "spam", thread: "spam@own", at: ago(4) });
	add("fresh", { direction: "inbound", from: "ann@x.org", to: "me@own", subject: "Offer", thread: "fresh@own", at: ago(3) });
	add("pair1", { direction: "inbound", from: "ann@x.org", to: "me@own", subject: "Re: Offer", inReplyTo: "<z@amazonses.com>", thread: "pair1@own", at: ago(3) });
	add("pair2", { direction: "outbound", from: "me@own", to: "ann@x.org", subject: "Re: Offer", inReplyTo: "<pair1@own>", thread: "pair1@own", at: ago(2) });

	add("begin", { direction: "outbound", from: "me@own", to: "ann@x.org", subject: "Offer", thread: "t-whole", at: ago(3.5) });
	add("answer", { direction: "inbound", from: "ann@x.org", to: "me@own", subject: "Re: Offer", inReplyTo: "<w@amazonses.com>", thread: "t-whole", at: ago(1) });

	assert.equal(await joinLooseReplies(env, NOW), 2);
	// "pair" answers the newest offer sent before it; the user's own answer moves along.
	assert.deepEqual(["loose", "spam", "fresh", "pair1", "pair2", "answer"].map(thread), ["t-sent", "spam@own", "fresh@own", "t-whole", "t-whole", "t-whole"]);
	assert.equal(await joinLooseReplies(env, NOW), 0);
});

test("opening a received reply shows the email it answers first", async (t) => {
	const { env, sql, add } = await open(t);
	const recent = (days) => Math.floor(Date.now() / 1000) - days * 86400;
	sql("INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('u', 'me@own', 'Me', 'x', 'user', 1)");
	sql("INSERT INTO domains (id, user_id, hostname, zone_id, created_at) VALUES ('d', 'u', 'own', 'z', 1)");
	sql("INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES ('mine', 'u', 'd', 'me', 1)");
	add("sent", { direction: "outbound", from: "me@own", to: "ann@x.org", subject: "Offer", thread: "t-sent", at: recent(5) });
	add("reply", { direction: "inbound", from: "ann@x.org", to: "me@own", subject: "Re: Offer", inReplyTo: "<x@amazonses.com>", thread: "reply@own", at: recent(4) });
	add("mine-again", { direction: "outbound", from: "me@own", to: "ann@x.org", subject: "Re: Offer", inReplyTo: "<reply@own>", thread: "reply@own", at: recent(3) });

	const user = { id: "u", email: "me@own", name: "Me", role: "user" };
	const { threadId, messages } = await getMessageThreadForUser(env, user, "mine-again");
	assert.equal(threadId, "t-sent");
	assert.deepEqual(messages.map((message) => message.id), ["sent", "reply", "mine-again"]);
	assert.equal(await getMessageThreadForUser(env, { ...user, id: "someone-else" }, "reply"), null);
});

test("joins stop at deleted originals, doubtful mail and nothing else", async (t) => {
	const { env, add, thread, sql } = await open(t);
	const long = `reply+${"0123456789".repeat(6)}@relay.example.org`;
	add("offer", { direction: "outbound", from: "me@own", to: "ann@x.org", subject: "Offer", thread: "t-offer", at: ago(9) });
	// The answered email was known (the conversation carries its id) and was deleted for good since.
	add("orphan", { direction: "inbound", from: "ann@x.org", to: "me@own", subject: "Re: Offer", inReplyTo: "<gone@own>", thread: "gone@own", at: ago(5) });
	add("doubtful", { direction: "inbound", from: "ann@x.org", to: "me@own", subject: "Re: Offer", inReplyTo: "<a@ses>", thread: "doubtful@own", at: ago(4) });
	sql("UPDATE messages SET spam_verdict = 'suspicious' WHERE id = 'doubtful'");
	// D1 refuses LIKE patterns over 50 bytes; relay addresses are longer.
	add("relayed", { direction: "outbound", from: "me@own", to: `Shop <${long}>`, subject: "Order 7", thread: "t-order", at: ago(3) });
	add("relay-reply", { direction: "inbound", from: long.toUpperCase(), to: "me@own", subject: "Re: Order 7", inReplyTo: "<b@ses>", thread: "relay-reply@own", at: ago(2) });

	add("unchecked", { direction: "inbound", from: "ann@x.org", to: "me@own", subject: "Re: Offer", inReplyTo: "<c@ses>", thread: "unchecked@own", at: ago(4) });
	sql("UPDATE messages SET spam_analysis_error = 'timeout' WHERE id = 'unchecked'");

	assert.equal(await joinLooseReplies(env, NOW), 1);
	assert.deepEqual(["orphan", "doubtful", "unchecked", "relay-reply"].map(thread), ["gone@own", "doubtful@own", "unchecked@own", "t-order"]);
	// Her next answer to the deleted email stays with her first one, not with the other offer; strangers stay out.
	const next = (senderAddress) => resolveThreadId(getDb(env), { mailboxId: "mine", messageId: "<n@x.org>", inReplyTo: "<gone@own>", senderAddress, subject: "Re: Offer", receivedAt: NOW });
	assert.equal(await next("ann@x.org"), "gone@own");
	assert.notEqual(await next("bob@x.org"), "gone@own");
	// Mail apps that sync over JMAP hear about the conversation that no longer exists.
	assert.equal(env.DB.db.prepare("SELECT count(*) AS n FROM jmap_changes WHERE thread_id = 'relay-reply@own' AND change = 'updated'").get().n, 1);
});

test("a forged spam message does not open a conversation to its reply address", async (t) => {
	const { env, sql, add } = await open(t);
	add("private", { direction: "outbound", from: "me@own", to: "ann@x.org", subject: "Salary", thread: "t-private", at: ago(3) });
	add("forged", { direction: "inbound", from: "ann@x.org", to: "me@own", subject: "Re: Salary", inReplyTo: "<private@own>", status: "spam", thread: "t-private", at: ago(2) });
	sql("UPDATE messages SET reply_to = 'evil@z.com' WHERE id = 'forged'");
	const next = (senderAddress) => resolveThreadId(getDb(env), { mailboxId: "mine", messageId: "<next@z>", inReplyTo: "<forged@own>", senderAddress, subject: null });
	assert.notEqual(await next("evil@z.com"), "t-private");
	assert.equal(await next("ann@x.org"), "t-private");
});
