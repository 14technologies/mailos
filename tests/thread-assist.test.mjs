import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-thread-assist-"));
after(() => rmSync(directory, { recursive: true, force: true }));

async function load(entry, name) {
	await build({
		entryPoints: [join(root, entry)],
		outfile: join(directory, `${name}.mjs`),
		bundle: true,
		format: "esm",
		platform: "node",
		logLevel: "silent",
		alias: { "@": join(root, "src") },
	});
	return import(pathToFileURL(join(directory, `${name}.mjs`)).href);
}

const assist = await load("src/lib/ai/thread-assist.ts", "thread-assist");

test("input: a draft needs an instruction; unknown tone and language fall back", () => {
	assert.equal(assist.normalizeThreadAssistInput({ kind: "draft", instruction: "  " }), null);
	assert.equal(assist.normalizeThreadAssistInput({ kind: "delete" }), null);
	assert.deepEqual(assist.normalizeThreadAssistInput({ kind: "summary", tone: "rude", language: "<script>" }), { kind: "summary", instruction: "", tone: "friendly", language: "en" });
	assert.equal(assist.normalizeThreadAssistInput({ kind: "draft", instruction: "say yes", tone: "short", language: "ur" }).tone, "short");
});

test("messages: quoted history is dropped, outbound is marked as me, newest kept when long", () => {
	const rows = [
		{ fromAddr: "Fariha <f@example.org>", direction: "inbound", createdAt: new Date("2026-12-16T02:06:00Z"), textBody: "Can we meet Tuesday?", htmlBody: null },
		{ fromAddr: "support@example.com", direction: "outbound", createdAt: new Date("2026-12-16T07:37:00Z"), textBody: "Tuesday works.\n\nOn Tue, Dec 16, 2026, Fariha <f@example.org> wrote:\n> Can we meet Tuesday?", htmlBody: null },
	];
	const messages = assist.threadAssistMessages(rows);
	assert.equal(messages.length, 2);
	assert.equal(messages[0].from, "Fariha");
	assert.equal(messages[1].outbound, true);
	assert.equal(messages[1].text, "Tuesday works.");
	const prompt = assist.threadAssistPrompt({ kind: "draft", instruction: "say 3 PM", tone: "friendly", language: "en" }, messages, "Meeting");
	assert.match(prompt, /support \(me\)|\(me\)/);
	assert.match(prompt, /say 3 PM$/);
	const long = Array.from({ length: 20 }, (_, index) => ({ fromAddr: "a@b.c", direction: "inbound", createdAt: new Date(), textBody: `${index} ${"x".repeat(3990)}`, htmlBody: null }));
	const kept = assist.threadAssistMessages(long);
	assert.ok(kept.length <= 6);
	assert.match(kept[kept.length - 1].text, /^19 /);
});

test("answers: JSON is read even with extra text, Markdown is cleaned, bad answers give null", () => {
	assert.deepEqual(assist.parseThreadSummary('Sure! {"summary": "**Meeting** moved to Tuesday.", "actions": ["Confirm 3 PM", ""]}'), { summary: "Meeting moved to Tuesday.", actions: ["Confirm 3 PM"] });
	assert.equal(assist.parseThreadSummary("no json"), null);
	assert.deepEqual(assist.parseThreadReplies('{"replies": ["Yes, works.", "Yes, works.", "Which room?", "Sorry, can\'t."]}'), ["Yes, works.", "Which room?", "Sorry, can't."]);
	assert.equal(assist.parseThreadReplies('{"replies": []}'), null);
	assert.equal(assist.parseThreadDraft('```json\n{"body": "Hi Fariha,\\n\\nTuesday at 3 PM works."}\n```'), "Hi Fariha,\n\nTuesday at 3 PM works.");
});
