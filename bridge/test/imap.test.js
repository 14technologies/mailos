import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { ImapFlow } from "imapflow";
import { createAuthenticator } from "../src/auth.js";
import { startImap, compactSet } from "../src/imap.js";
import { startSmtp } from "../src/smtp.js";
import { UidStore } from "../src/uidstore.js";
import { CommandReader, parseFetchItems, parseSequenceSet, parseSearch, tokenize, IString } from "../src/imap-syntax.js";
import { decodeMailboxName, describe as describeMime, encodeMailboxName, parsePart, sectionBytes, toCrlf } from "../src/mime.js";
import { createFakeMailos } from "./fake-mailos.js";

const fake = createFakeMailos();
const { token: TOKEN, address: ADDRESS } = fake;

const PLAIN = "From: Alice <alice@example.com>\r\nTo: fariha@example.com\r\nSubject: Hello Fariha\r\nDate: Tue, 1 Dec 2026 10:00:00 +0000\r\nMessage-ID: <hello@example.com>\r\n\r\nHi there,\r\nsee you soon.\r\n";
const MULTI = [
	"From: \"Bob, Jr.\" <bob@example.com>",
	"To: fariha@example.com, Team: carol@example.com, dan@example.com;",
	"Subject: Quarterly report",
	"Date: Thu, 10 Dec 2026 09:00:00 +0000",
	"MIME-Version: 1.0",
	'Content-Type: multipart/mixed; boundary="b1"',
	"",
	"--b1",
	"Content-Type: text/plain; charset=utf-8",
	"",
	"Numbers attached.",
	"--b1",
	"Content-Type: application/pdf; name=report.pdf",
	"Content-Disposition: attachment; filename=report.pdf",
	"Content-Transfer-Encoding: base64",
	"",
	"JVBERi0xLjQK",
	"--b1--",
	"",
].join("\r\n");

let imap;
let smtp;
let store;
let port;

before(async () => {
	await fake.listen();
	fake.addEmail({ id: "e1", raw: PLAIN, receivedAt: "2026-12-01T10:00:00Z" });
	fake.addEmail({ id: "e2", raw: MULTI, receivedAt: "2026-12-10T09:00:00Z", keywords: { $seen: true, $flagged: true } });
	fake.addEmail({ id: "t1", mailbox: "trash", raw: "From: x@example.com\r\nSubject: old junk\r\n\r\nbye\r\n", receivedAt: "2026-11-01T00:00:00Z", keywords: { $seen: true } });
	store = new UidStore(":memory:");
	const authenticate = createAuthenticator({ baseUrl: fake.base });
	imap = await startImap({ port: 0, host: "127.0.0.1", implicitTls: false, tlsOptions: null, authenticate, store, idlePollMs: 100 });
	smtp = await startSmtp({ port: 0, host: "127.0.0.1", secure: false, tlsOptions: null, authenticate, onSent: (a, m, id) => store.recordSent(a, m, id) });
	port = imap.address().port;
});
after(() => {
	imap.close();
	smtp.close();
	fake.close();
	store.close();
});

async function connect() {
	const client = new ImapFlow({ host: "127.0.0.1", port, secure: false, auth: { user: ADDRESS, pass: TOKEN }, logger: false, disableAutoIdle: true });
	await client.connect();
	return client;
}

/** Talks to a line-based server: sends each command once the expected reply arrives. */
function converse(steps, { onStep } = {}) {
	return new Promise((resolve, reject) => {
		const socket = net.connect(port, "127.0.0.1");
		let transcript = "";
		let i = 0;
		socket.setTimeout(5000, () => reject(new Error(`timeout; transcript:\n${transcript}`)));
		socket.on("data", (d) => {
			transcript += d.toString("latin1");
			while (i < steps.length && steps[i].until.test(transcript)) {
				const step = steps[i++];
				onStep?.(step);
				if (step.send !== undefined) socket.write(`${step.send}\r\n`);
				if (i === steps.length) socket.end();
			}
		});
		socket.on("end", () => resolve(transcript));
		socket.on("error", reject);
	});
}

// --- syntax and MIME units -------------------------------------------------------

test("tokenizer reads atoms, strings, literals, lists and bracketed sections", () => {
	const tokens = tokenize('1:* (UID BODY.PEEK[HEADER.FIELDS (FROM TO)]<0.100>) "a \\"q\\"" {3}\r\nabc NIL');
	assert.equal(tokens[0], "1:*");
	assert.deepEqual(tokens[1], ["UID", "BODY.PEEK[HEADER.FIELDS (FROM TO)]<0.100>"]);
	assert.deepEqual(tokens[2], new IString('a "q"'));
	assert.deepEqual(tokens[3], new IString("abc"));
	assert.equal(tokens[4], "NIL");
});

test("command reader waits for literals and asks to continue only when synchronizing", () => {
	const commands = [];
	let continues = 0;
	const reader = new CommandReader({ onCommand: (c) => commands.push(c), onContinue: () => continues++, onTooBig: () => {} });
	reader.push(Buffer.from("a1 LOGIN {4}\r\n"));
	assert.equal(continues, 1);
	reader.push(Buffer.from("userx {3+}\r\npwd\r\na2 NOOP\r\n"));
	assert.deepEqual(commands, ["a1 LOGIN {4}\r\nuserx {3+}\r\npwd", "a2 NOOP"]);
	assert.equal(continues, 1);
});

test("sequence sets treat * as the largest number, also in reversed ranges", () => {
	const inSet = parseSequenceSet("2:4,9,20:*", 12);
	assert.deepEqual([1, 2, 3, 4, 5, 9, 11, 12].map(inSet), [false, true, true, true, false, true, false, true]);
	assert.equal(parseSequenceSet("90:*", 12)(12), true);
	assert.equal(compactSet([1, 2, 3, 5, 7, 8]), "1:3,5,7:8");
});

test("FETCH items and SEARCH keys parse", () => {
	const items = parseFetchItems(["UID", "BODY.PEEK[1.MIME]", "BODY[]<10.5>", "ALL"]);
	assert.deepEqual(items[1].section, { path: [1], text: "MIME", fields: [] });
	assert.deepEqual(items[2].partial, { start: 10, length: 5 });
	assert.ok(items.some((i) => i.name === "ENVELOPE"));
	const tree = parseSearch(tokenize('OR FROM alice NOT SEEN UID 1:5 SINCE 1-Dec-2026'));
	assert.equal(tree.items[0].op, "or");
	assert.equal(tree.items[1].key, "UID");
});

test("MIME: BODYSTRUCTURE, ENVELOPE groups and sections", () => {
	const raw = toCrlf(Buffer.from(MULTI));
	const meta = describeMime(raw);
	assert.equal(meta.size, raw.length);
	assert.match(meta.bodystructure, /^\(\("TEXT" "PLAIN" \("CHARSET" "utf-8"\) NIL NIL "7BIT" 17 1 NIL NIL NIL NIL\)\("APPLICATION" "PDF" \("NAME" "report.pdf"\) NIL NIL "BASE64" 12 NIL \("ATTACHMENT" \("FILENAME" "report.pdf"\)\) NIL NIL\) "MIXED" \("BOUNDARY" "b1"\) NIL NIL NIL\)$/);
	assert.match(meta.envelope, /\(\("Bob, Jr\." NIL "bob" "example\.com"\)\)/);
	assert.match(meta.envelope, /\(NIL NIL "Team" NIL\)\(NIL NIL "carol" "example\.com"\)\(NIL NIL "dan" "example\.com"\)\(NIL NIL NIL NIL\)/);
	const tree = parsePart(raw);
	assert.equal(sectionBytes(raw, tree, { path: [1], text: "" }), "Numbers attached.");
	assert.equal(sectionBytes(raw, tree, { path: [2], text: "" }), "JVBERi0xLjQK");
	assert.match(sectionBytes(raw, tree, { path: [2], text: "MIME" }), /^Content-Type: application\/pdf/);
	assert.equal(sectionBytes(raw, tree, { path: [], text: "HEADER.FIELDS", fields: ["subject"] }), "Subject: Quarterly report\r\n\r\n");
	assert.equal(sectionBytes(raw, tree, { path: [3], text: "" }), null);
});

test("modified UTF-7 mailbox names round-trip", () => {
	assert.equal(encodeMailboxName("Entwürfe & Co"), "Entw&APw-rfe &- Co");
	assert.equal(decodeMailboxName("Entw&APw-rfe &- Co"), "Entwürfe & Co");
	assert.equal(decodeMailboxName(encodeMailboxName("日本語")), "日本語");
});

test("UID store keeps UIDs stable and never reuses them", () => {
	const s = new UidStore(":memory:");
	const first = s.reconcile("box", ["a", "b", "c"]);
	assert.deepEqual(first.map((r) => r.uid), [1, 2, 3]);
	const second = s.reconcile("box", ["a", "c", "d"]);
	assert.deepEqual(second, [{ uid: 1, id: "a" }, { uid: 3, id: "c" }, { uid: 4, id: "d" }]);
	assert.equal(s.assign("box", "b"), 5);
	assert.equal(s.mailbox("box").uidnext, 6);
	s.close();
});

// --- protocol ----------------------------------------------------------------------

test("IMAP rejects a wrong app password and advertises capabilities", async () => {
	const t = await converse([
		{ until: /\* OK \[CAPABILITY [^\]]*AUTH=PLAIN[^\]]*\]/, send: `a1 LOGIN ${ADDRESS} wrong` },
		{ until: /a1 NO/, send: "a2 LOGOUT" },
		{ until: /a2 OK/ },
	]);
	assert.match(t, /a1 NO \[AUTHENTICATIONFAILED\] Invalid app password/);
	assert.match(t, /IDLE/);
	assert.match(t, /UIDPLUS/);
	assert.match(t, /MOVE/);
});

test("IMAP AUTHENTICATE PLAIN with a continuation, then LIST with SPECIAL-USE", async () => {
	const plain = Buffer.from(`\0${ADDRESS}\0${TOKEN}`).toString("base64");
	const t = await converse([
		{ until: /\* OK/, send: "a1 AUTHENTICATE PLAIN" },
		{ until: /\+ \r\n/, send: plain },
		{ until: /a1 OK/, send: 'a2 LIST "" "*"' },
		{ until: /a2 OK/, send: 'a3 LIST (SPECIAL-USE) "" "*"' },
		{ until: /a3 OK/, send: "a4 LOGOUT" },
		{ until: /a4 OK/ },
	]);
	assert.match(t, /\* LIST \(\\HasNoChildren\) "\/" "INBOX"/);
	assert.match(t, /\* LIST \(\\HasNoChildren \\Sent\) "\/" "Sent"/);
	assert.match(t, /\* LIST \(\\HasNoChildren \\Junk\) "\/" "Spam"/);
	assert.match(t, /\* LIST \(\\HasNoChildren\) "\/" "Projects"/);
	const special = t.slice(t.indexOf("a2 OK"));
	assert.doesNotMatch(special, /"Projects"/);
	assert.match(special, /\\Trash\) "\/" "Trash"/);
});

test("LIST, SELECT and STATUS through a real client", async () => {
	const client = await connect();
	const boxes = await client.list();
	const byUse = Object.fromEntries(boxes.filter((b) => b.specialUse).map((b) => [b.specialUse, b.path]));
	assert.deepEqual(byUse, { "\\Inbox": "INBOX", "\\Drafts": "Drafts", "\\Sent": "Sent", "\\Archive": "Archive", "\\Junk": "Spam", "\\Trash": "Trash" });
	const status = await client.status("INBOX", { messages: true, unseen: true, uidNext: true, uidValidity: true });
	assert.equal(status.messages, 2);
	assert.equal(status.unseen, 1);
	const box = await client.mailboxOpen("INBOX");
	assert.equal(box.exists, 2);
	assert.equal(Number(box.uidNext), status.uidNext);
	assert.ok(box.uidValidity > 0n);
	await client.logout();
});

test("FETCH flags, envelope, structure, size, sections and partials", async () => {
	const client = await connect();
	await client.mailboxOpen("INBOX");
	const messages = [];
	for await (const msg of client.fetch("1:*", { uid: true, flags: true, envelope: true, bodyStructure: true, internalDate: true, size: true, source: true })) messages.push(msg);
	assert.equal(messages.length, 2);
	const [hello, report] = messages;
	assert.ok(hello.uid < report.uid, "older mail has the lower UID");
	assert.equal(hello.envelope.subject, "Hello Fariha");
	assert.equal(hello.envelope.from[0].address, "alice@example.com");
	assert.deepEqual([...hello.flags], []);
	assert.deepEqual([...report.flags].sort(), ["\\Flagged", "\\Seen"]);
	assert.equal(hello.size, hello.source.length, "RFC822.SIZE is the size of BODY[]");
	assert.equal(hello.internalDate.toISOString(), "2026-12-01T10:00:00.000Z");
	assert.equal(report.bodyStructure.childNodes[1].type, "application/pdf");
	assert.equal(report.bodyStructure.childNodes[1].dispositionParameters.filename, "report.pdf");

	const part = await client.fetchOne(String(report.uid), { uid: true, bodyParts: ["1", "2.mime"], headers: ["subject"] }, { uid: true });
	assert.equal(part.bodyParts.get("1").toString(), "Numbers attached.");
	assert.match(part.bodyParts.get("2.mime").toString(), /attachment; filename=report\.pdf/);
	assert.equal(part.headers.toString().trim(), "Subject: Quarterly report");
	const { content } = await client.download(String(report.uid), "2", { uid: true });
	const chunks = [];
	for await (const chunk of content) chunks.push(chunk);
	assert.equal(Buffer.concat(chunks).toString(), "%PDF-1.4\n");
	assert.equal(fake.state.emails.get("e1").keywords.$seen, undefined, "BODY.PEEK leaves mail unread");
	await client.logout();
});

test("BODY[] without PEEK marks the message read and reports FLAGS", async () => {
	const t = await converse([
		{ until: /\* OK/, send: `a1 LOGIN ${ADDRESS} ${TOKEN}` },
		{ until: /a1 OK/, send: "a2 SELECT INBOX" },
		{ until: /a2 OK \[READ-WRITE\]/, send: "a3 FETCH 1 (BODY[TEXT]<0.8>)" },
		{ until: /a3 OK/, send: "a4 LOGOUT" },
		{ until: /a4 OK/ },
	]);
	assert.match(t, /\* 1 FETCH \(BODY\[TEXT\]<0> \{8\}\r\nHi there FLAGS \(\\Seen\)\)/);
	assert.equal(fake.state.emails.get("e1").keywords.$seen, true);
	fake.state.emails.get("e1").keywords = {};
});

test("STORE maps \\Seen and \\Flagged to MailOS and keeps \\Answered in the bridge", async () => {
	const client = await connect();
	await client.mailboxOpen("INBOX");
	const uid = (await client.search({ subject: "Hello" }, { uid: true }))[0];
	await client.messageFlagsAdd(String(uid), ["\\Flagged", "\\Answered", "$Forwarded"], { uid: true });
	assert.equal(fake.state.emails.get("e1").keywords.$flagged, true);
	await client.messageFlagsRemove(String(uid), ["\\Flagged"], { uid: true });
	assert.equal(fake.state.emails.get("e1").keywords.$flagged, undefined);
	await client.logout();

	const again = await connect();
	await again.mailboxOpen("INBOX");
	const msg = await again.fetchOne(String(uid), { flags: true }, { uid: true });
	assert.deepEqual([...msg.flags].sort(), ["$Forwarded", "\\Answered"]);
	await again.messageFlagsRemove(String(uid), ["\\Answered", "$Forwarded"], { uid: true });
	await again.logout();
});

test("SEARCH by flags, text, date and UID", async () => {
	const client = await connect();
	await client.mailboxOpen("INBOX");
	const all = await client.search({ all: true }, { uid: true });
	assert.equal(all.length, 2);
	assert.deepEqual(await client.search({ seen: false }, { uid: true }), [all[0]]);
	assert.deepEqual(await client.search({ flagged: true }, { uid: true }), [all[1]]);
	assert.deepEqual(await client.search({ from: "alice" }, { uid: true }), [all[0]]);
	assert.deepEqual(await client.search({ body: "numbers attached" }, { uid: true }), [all[1]]);
	assert.deepEqual(await client.search({ since: new Date("2026-12-05") }, { uid: true }), [all[1]]);
	assert.deepEqual(await client.search({ or: [{ from: "bob" }, { subject: "hello" }] }, { uid: true }), all);
	assert.deepEqual(await client.search({ uid: `${all[1]}:*`, seen: true }, { uid: true }), [all[1]]);
	assert.deepEqual(await client.search({ header: { "message-id": "<hello@example.com>" } }), [1]);
	await client.logout();
});

test("APPEND stores drafts, refuses Inbox and links Sent copies to what SMTP sent", async () => {
	const client = await connect();
	const draft = "From: fariha@example.com\r\nTo: x@example.com\r\nSubject: Draft one\r\nMessage-ID: <draft-1@client>\r\n\r\nUnfinished\r\n";
	const appended = await client.append("Drafts", draft, ["\\Seen"]);
	assert.ok(appended.uid > 0);
	assert.ok(appended.uidValidity > 0n);
	const stored = [...fake.state.emails.values()].find((e) => e.raw.includes("Draft one"));
	assert.equal(stored.mailboxId, "mbx_1~drafts");
	await client.mailboxOpen("Drafts");
	const listed = await client.fetchOne(String(appended.uid), { envelope: true, flags: true }, { uid: true });
	assert.equal(listed.envelope.subject, "Draft one");
	assert.ok(listed.flags.has("\\Draft"));

	const big = `From: fariha@example.com\r\nSubject: Big draft\r\n\r\n${"0123456789abcdef".repeat(32 * 1024)}\r\n`;
	const bigAppend = await client.append("Drafts", big);
	assert.ok(bigAppend.uid > appended.uid, "a 512 KB literal is accepted");
	assert.equal([...fake.state.emails.values()].find((e) => e.raw.includes("Big draft")).raw.length, big.length);

	await assert.rejects(client.append("INBOX", draft), /CANNOT|Command failed/);
	await assert.rejects(client.append("Sent", draft.replace("draft-1", "unknown")), /Command failed/);

	// Send through the bridge's SMTP server, then save the "sent copy" the way mail apps do.
	const outgoing = "From: fariha@example.com\r\nTo: y@example.com\r\nSubject: Sent one\r\nMessage-ID: <sent-1@client>\r\n\r\nHello\r\n";
	const auth = Buffer.from(`\0${ADDRESS}\0${TOKEN}`).toString("base64");
	await new Promise((resolve, reject) => {
		const socket = net.connect(smtp.server.address().port, "127.0.0.1");
		const steps = [[/^220 /m, "EHLO t"], [/^250 /m, `AUTH PLAIN ${auth}`], [/^235 /m, "MAIL FROM:<fariha@example.com>"], [/250 .*Accepted/i, "RCPT TO:<y@example.com>"], [/(250 .*Accepted[\s\S]*){2}/i, "DATA"], [/^354 /m, `${outgoing}.`], [/accepted by MailOS/, "QUIT"]];
		let seen = "";
		let i = 0;
		socket.on("data", (d) => {
			seen += d;
			while (i < steps.length && steps[i][0].test(seen)) socket.write(`${steps[i++][1]}\r\n`);
		});
		socket.on("end", resolve);
		socket.on("error", reject);
	});
	const sentCopy = await client.append("Sent", outgoing, ["\\Seen"]);
	const box = await client.mailboxOpen("Sent");
	assert.equal(box.exists, 1, "no duplicate in Sent");
	const msg = await client.fetchOne("1", { uid: true, envelope: true });
	assert.equal(msg.uid, sentCopy.uid);
	assert.equal(msg.envelope.subject, "Sent one");
	await client.logout();
});

test("MOVE files a message in another folder with COPYUID and EXPUNGE", async () => {
	const client = await connect();
	await client.mailboxOpen("INBOX");
	const uid = (await client.search({ from: "bob" }, { uid: true }))[0];
	const expunged = [];
	client.on("expunge", (event) => expunged.push(event.seq));
	const result = await client.messageMove(String(uid), "Projects", { uid: true });
	assert.equal(fake.state.emails.get("e2").mailboxId, "mbx_1~f~fld1");
	assert.ok(result.uidMap.get(uid) > 0);
	assert.deepEqual(expunged, [2]);
	assert.equal(client.mailbox.exists, 1);
	const projects = await client.mailboxOpen("Projects");
	assert.equal(projects.exists, 1);
	const moved = await client.fetchOne("1", { uid: true, envelope: true });
	assert.equal(moved.uid, result.uidMap.get(uid));
	// A received message cannot go to Sent; the move is refused.
	assert.equal(await client.messageMove("1", "Sent"), false);
	await client.messageMove("1", "INBOX");
	await client.logout();
});

test("COPY then \\Deleted + EXPUNGE (the old way to move) leaves one copy in the target", async () => {
	const client = await connect();
	await client.mailboxOpen("INBOX");
	const before = await client.search({ subject: "Quarterly" }, { uid: true });
	await client.messageCopy(String(before[0]), "Archive", { uid: true });
	await client.messageFlagsAdd(String(before[0]), ["\\Deleted"], { uid: true });
	await client.messageDelete(String(before[0]), { uid: true });
	assert.equal(fake.state.emails.get("e2").mailboxId, "mbx_1~archive");
	const archive = await client.mailboxOpen("Archive");
	assert.equal(archive.exists, 1);
	await client.messageMove("1", "INBOX");
	await client.logout();
});

test("\\Deleted + EXPUNGE moves to Trash, and deletes for good from Trash", async () => {
	const client = await connect();
	await client.mailboxOpen("INBOX");
	const doomed = fake.addEmail({ raw: "From: spam@example.com\r\nSubject: delete me\r\n\r\nx\r\n", receivedAt: "2026-12-12T00:00:00Z" });
	await client.noop();
	assert.equal(client.mailbox.exists, 3);
	const uid = (await client.search({ subject: "delete me" }, { uid: true }))[0];
	assert.ok(await client.messageDelete(String(uid), { uid: true }));
	assert.equal(fake.state.emails.get(doomed).mailboxId, "mbx_1~trash");
	assert.equal(client.mailbox.exists, 2);

	await client.mailboxOpen("Trash");
	const inTrash = await client.search({ subject: "delete me" }, { uid: true });
	await client.messageDelete(String(inTrash[0]), { uid: true });
	assert.equal(fake.state.emails.has(doomed), false);
	await client.logout();
});

test("IDLE reports new mail and flag changes made elsewhere", async () => {
	let added = false;
	const t = await converse(
		[
			{ until: /\* OK/, send: `a1 LOGIN ${ADDRESS} ${TOKEN}` },
			{ until: /a1 OK/, send: "a2 SELECT INBOX" },
			{ until: /a2 OK/, send: "a3 IDLE" },
			{ until: /\+ idling/, name: "idle" },
			{ until: /\* 3 EXISTS/, name: "exists" },
			{ until: /\* 1 FETCH \(UID \d+ FLAGS \(\\Seen\)\)/, send: "DONE" },
			{ until: /a3 OK IDLE terminated/, send: "a4 LOGOUT" },
			{ until: /a4 OK/ },
		],
		{
			onStep: (step) => {
				if (step.name === "idle" && !added) {
					added = true;
					fake.addEmail({ id: "e9", raw: "From: carol@example.com\r\nSubject: new\r\n\r\nhi\r\n", receivedAt: "2026-12-13T00:00:00Z" });
				}
				if (step.name === "exists") {
					fake.state.emails.get("e1").keywords.$seen = true;
					fake.state.log.push([++fake.state.seq, "e1"]);
				}
			},
		},
	);
	assert.match(t, /\* 3 EXISTS/);
	fake.state.emails.get("e1").keywords = {};
});

test("UIDs and UIDVALIDITY stay the same across connections", async () => {
	const a = await connect();
	const boxA = await a.mailboxOpen("INBOX");
	const uidsA = await a.search({ all: true }, { uid: true });
	await a.logout();
	const b = await connect();
	const boxB = await b.mailboxOpen("INBOX");
	assert.equal(boxB.uidValidity, boxA.uidValidity);
	assert.deepEqual(await b.search({ all: true }, { uid: true }), uidsA);
	await b.logout();
});

test("CREATE, RENAME and DELETE folders", async () => {
	const client = await connect();
	await client.mailboxCreate("Clients");
	assert.ok((await client.list()).some((b) => b.path === "Clients"));
	await client.mailboxRename("Clients", "Customers");
	const names = (await client.list()).map((b) => b.path);
	assert.ok(names.includes("Customers") && !names.includes("Clients"));
	await client.mailboxDelete("Customers");
	assert.ok(!(await client.list()).some((b) => b.path === "Customers"));
	await assert.rejects(client.mailboxDelete("INBOX"));
	await client.logout();
});
