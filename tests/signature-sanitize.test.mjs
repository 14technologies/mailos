import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "signature-sanitize-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	entryPoints: [join(root, "src/lib/email/html-fragment-sanitizer.ts")],
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	packages: "external",
	logLevel: "silent",
});
const { sanitizeSignature, sanitizeHtmlFragment } = await import(pathToFileURL(join(directory, "entry.mjs")).href);

test("plain-text signatures are kept as typed", () => {
	assert.equal(sanitizeSignature("  Sam Lee\nSales · Acme <sam@acme.test>  "), "Sam Lee\nSales · Acme <sam@acme.test>");
	assert.equal(sanitizeSignature("   "), null);
	assert.equal(sanitizeSignature(null), null);
});

test("HTML signatures lose scripts, handlers and unsafe URLs but keep layout", () => {
	const dirty = `<table style="color:#333"><tr><td onclick="steal()"><strong>Sam</strong><br>
		<a href="javascript:alert(1)">bad</a> <a href="https://acme.test">Acme</a>
		<img src="https://acme.test/logo.png" onerror="x()" alt="Acme"></td></tr></table>
		<script>alert(1)</script><style>body{display:none}</style><iframe src="https://evil.test"></iframe>
		<form action="https://evil.test"><input name="p"></form><!-- note -->`;
	const clean = sanitizeSignature(dirty);
	assert.match(clean, /<table style="color:#333">/);
	assert.match(clean, /<strong>Sam<\/strong>/);
	assert.match(clean, /<a href="https:\/\/acme.test">Acme<\/a>/);
	assert.match(clean, /<img src="https:\/\/acme.test\/logo.png" alt="Acme">/);
	for (const banned of ["onclick", "onerror", "javascript:", "<script", "<style", "<iframe", "<form", "<input", "<!--"]) {
		assert.ok(!clean.includes(banned), `${banned} should be removed: ${clean}`);
	}
});

test("inline base64 images are allowed in signatures only", () => {
	const png = "data:image/png;base64,iVBORw0KGgo=";
	assert.match(sanitizeSignature(`<img src="${png}">`), /data:image\/png/);
	assert.doesNotMatch(sanitizeHtmlFragment(`<img src="${png}">`), /data:image/);
	assert.doesNotMatch(sanitizeSignature(`<img src="data:text/html;base64,PHNjcmlwdD4=">`), /data:/);
});

test("style attributes with script URLs are dropped", () => {
	const clean = sanitizeSignature(`<div style="background:url(javascript:alert(1))">Hi</div>`);
	assert.equal(clean, "<div>Hi</div>");
});
