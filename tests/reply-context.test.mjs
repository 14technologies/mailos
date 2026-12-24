import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-reply-context-"));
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

const { replyContext } = await load("src/components/compose/reply-context.ts", "reply-context");

test("a reply's quote gives the sender, the date and the original text", () => {
	// What splitQuotedHtml hands the composer for a reply made by buildReplyQuoteHtml.
	const quoted = '<div style="margin-top:1.4em">On Tue, Dec 16, 2026, 2:06 AM, "Fariha" &lt;fariha@example.org&gt; wrote:</div><blockquote style="x"><div>It was rain last night</div><div><br></div><div>Sent from my phone</div></blockquote>';
	const context = replyContext(quoted);
	assert.equal(context.when, "Tue, Dec 16, 2026, 2:06 AM");
	assert.match(context.sender, /fariha@example\.org/);
	assert.match(context.preview, /^It was rain last night/);
	assert.match(context.preview, /Sent from my phone$/);
});

test("no quote, no card; a quote without the usual first line still shows its text", () => {
	assert.equal(replyContext(null), null);
	assert.equal(replyContext("   "), null);
	const context = replyContext("<blockquote><div>Just the text</div></blockquote>");
	assert.deepEqual(context, { sender: "", when: "", preview: "Just the text" });
});

test("a draft without a quote finds the email it answers in the conversation", async () => {
	const { answeredMessage } = await load("src/components/compose/reply-context.ts", "reply-context-answered");
	const thread = [
		{ id: "a", direction: "inbound", providerMessageId: "<first@x>" },
		{ id: "b", direction: "outbound", providerMessageId: "second@x" },
		{ id: "c", direction: "inbound", providerMessageId: "third@x" },
		{ id: "d", direction: "outbound", providerMessageId: "fourth@x" },
	];
	assert.equal(answeredMessage(thread, "first@x").id, "a");
	assert.equal(answeredMessage(thread, "<second@x>").id, "b");
	assert.equal(answeredMessage(thread, "gone@x").id, "c");
	assert.equal(answeredMessage(thread, null), null);
	assert.equal(answeredMessage([], "first@x"), null);
});

test("a conversation shows the answered email above the answer unless the reader chose newest first", async () => {
	const source = readFileSync(join(root, "src/components/messages/use-latest-messages-first.ts"), "utf8");
	assert.match(source, /getItem\(STORAGE_KEY\) === "on"/);
	assert.match(source, /useState\(false\)/);
	const { partitionThread } = await load("src/components/messages/conversation-thread-utils.ts", "partition");
	const thread = ["question", "answer"].map((id) => ({ id }));
	assert.deepEqual(partitionThread(thread, "answer", "before", false).map((item) => item.id), ["question"]);
	assert.deepEqual(partitionThread(thread, "answer", "after", false), []);
});
