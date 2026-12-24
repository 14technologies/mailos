import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-import-limits-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	stdin: {
		contents: `
			export { ImportUploadError, parseImportForm } from "./src/app/api/import/messages/utils.ts";
			export * from "./src/lib/import/backup-file-utils.ts";
			export { runTakeoutImport, splitMbox } from "./src/lib/import/gmail-takeout-utils.ts";
			export { gridToXlsx, parseXlsx } from "./src/lib/campaigns/spreadsheet.ts";
		`,
		resolveDir: root,
		sourcefile: "import-limits-test-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	logLevel: "silent",
});
const app = await import(pathToFileURL(join(directory, "entry.mjs")).href);

const MB = 1024 * 1024;
const file = (name, size = 1000, type = "") => ({ name, size, type });

test("every chosen file is either imported or named to the user", () => {
	const sorted = app.sortBackupFiles([
		file("huge.mbox", 5000 * MB), file("old.MBX"), file("a.eml", 12 * MB), file("b.eml", 12 * MB), file("c.eml"),
		file("big.eml", 25 * MB), file("outlook.pst"), file("empty.eml", 0), file("noext", 10, "message/rfc822"),
	]);
	assert.deepEqual(sorted.mbox.map((item) => item.name), ["huge.mbox", "old.MBX"]);
	assert.deepEqual(sorted.emlBatches.map((batch) => batch.map((item) => item.name)), [["a.eml"], ["b.eml", "c.eml", "noext"]]);
	assert.deepEqual(sorted.tooLarge.map((item) => item.name), ["big.eml"]);
	assert.deepEqual(sorted.unsupported.map((item) => item.name), ["outlook.pst", "empty.eml"]);
	assert.equal(app.sortBackupFiles(Array.from({ length: 2500 }, (_, i) => file(`${i}.eml`, 10))).emlBatches.length, 3);
	assert.equal(app.listFileNames([file("a"), file("b"), file("c"), file("d")]), "a, b, c +1");
});

function upload(files, fields = {}) {
	const form = new FormData();
	for (const [key, value] of Object.entries({ mailboxId: "mb1", destination: "system:inbox", ...fields })) form.set(key, value);
	for (const [name, content, type] of files) form.append("files", new Blob([content], { type: type ?? "" }), name);
	return new Request("https://mail.test/api/import/messages", { method: "POST", body: form });
}
const mbox = (count) => Array.from({ length: count }, (_, i) => `From a@b.test Thu Oct 22 10:11:12 2026\nSubject: ${i}\n\nHello\n\n`).join("");

test("an upload over the message limit is refused instead of cut short", async () => {
	assert.equal((await app.parseImportForm(upload([["a.mbox", mbox(100)]]))).messages.length, 100);
	await assert.rejects(app.parseImportForm(upload([["a.mbox", mbox(101)]])), (error) => error instanceof app.ImportUploadError && error.status === 413 && /101/.test(error.message));
	assert.equal((await app.parseImportForm(upload([["a.mbox", mbox(5000)]], { background: "1" }))).messages.length, 5000);
	await assert.rejects(app.parseImportForm(upload([["a.mbox", mbox(5001)]], { background: "1" })), /5001/);
});

test("files that are not mail are named instead of ignored", async () => {
	await assert.rejects(app.parseImportForm(upload([["a.eml", "Subject: x\n\nx"], ["photo.jpg", "x", "image/jpeg"]])), /photo\.jpg/);
	await assert.rejects(app.parseImportForm(upload([["archive.pst", "x"]])), /archive\.pst/);
	assert.equal((await app.parseImportForm(upload([["message", "Subject: x\n\nx", "message/rfc822"]]))).messages.length, 1);
});

async function* chunks(text) {
	yield new TextEncoder().encode(text);
}

test("a plain .mbox goes to the chosen section in parts, with the state left to the server", async () => {
	const batches = [];
	const summary = await app.runTakeoutImport(app.splitMbox(chunks(mbox(250))), {
		destination: { type: "system", section: "inbox" },
		resolveFolder: async (id) => id,
		upload: async (destination, messages) => {
			batches.push({ destination, count: messages.length });
			assert.equal(messages[0].read, undefined);
			return { status: 200, data: { imported: messages.length, skipped: 0, errors: [] } };
		},
	});
	assert.deepEqual(batches, [{ destination: "system:inbox", count: 100 }, { destination: "system:inbox", count: 100 }, { destination: "system:inbox", count: 50 }]);
	assert.equal(summary.imported, 250);
	const folder = [];
	await app.runTakeoutImport(app.splitMbox(chunks(mbox(1))), { destination: { type: "folder", name: "fld_1" }, resolveFolder: async (id) => id, upload: async (destination) => { folder.push(destination); return { status: 200, data: { imported: 1 } }; } });
	assert.deepEqual(folder, ["folder:fld_1"]);
	assert.equal((await app.runTakeoutImport(app.splitMbox(chunks("just text")), { destination: { type: "system", section: "inbox" }, dryRun: true })).read, 0);
});

test("an Excel export survives control characters and a long list", async () => {
	const grid = [["Email", "Notes"], ...Array.from({ length: 130_000 }, (_, i) => [`p${i}@example.org`, i === 0 ? "a\u0000b\u000bc & <d>\u001f" : ""])];
	const bytes = app.gridToXlsx(grid);
	const parsed = await app.parseXlsx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
	assert.deepEqual(parsed[1], ["p0@example.org", "abc & <d>"]);
});
