import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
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
