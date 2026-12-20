import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-reader-"));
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

const { summarizeRecipients } = await load("src/components/messages/recipient-summary.ts", "recipient-summary");
const { isMessageReadingPath } = await load("src/components/messages/reading-path.ts", "reading-path");

test("recipient line reads like Gmail: me first, then names", () => {
	assert.equal(summarizeRecipients("Careers <careers@codeesk.com>, Me <Mohsin@Example.com>", null, ["mohsin@example.com"], "me"), "me, Careers");
	assert.equal(summarizeRecipients("sales@example.com", "Ann <ann@example.com>", [], "me"), "sales, Ann");
	assert.equal(summarizeRecipients("a@x.com, a@x.com", null, [], "me"), "a");
	assert.equal(summarizeRecipients("a@x.com, b@x.com, c@x.com, d@x.com, e@x.com", null, [], "me"), "a, b, c, +2");
	assert.equal(summarizeRecipients(null, null, ["me@x.com"], "me"), "");
});

test("phones read open messages full screen, not lists or other pages", () => {
	for (const path of ["/inbox/msg_1", "/sent/msg_1", "/all-inboxes/msg_1", "/folders/fld_1/msg_1", "/starred/msg_1"]) {
		assert.equal(isMessageReadingPath(path), true, path);
	}
	for (const path of ["/inbox", "/folders/fld_1", "/drafts/msg_1", "/compose", "/campaigns/new", "/rules/abc", "/"]) {
		assert.equal(isMessageReadingPath(path), false, path);
	}
});

test("full recipient addresses setting shows name and address", () => {
	assert.equal(summarizeRecipients("Ann <ann@example.com>, me@x.com", null, ["me@x.com"], "me", 3, true), "me, Ann <ann@example.com>");
});
