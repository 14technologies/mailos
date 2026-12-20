import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-email-button-"));
after(() => rmSync(directory, { recursive: true, force: true }));

async function load(entry, name, options = {}) {
	await build({
		entryPoints: [join(root, entry)],
		outfile: join(directory, `${name}.mjs`),
		bundle: true,
		format: "esm",
		platform: "node",
		logLevel: "silent",
		...options,
	});
	return import(pathToFileURL(join(directory, `${name}.mjs`)).href);
}

const button = await load("src/lib/email/email-button.ts", "email-button");
const base = { ...button.DEFAULT_EMAIL_BUTTON };

test("button links: only web, mailto, tel and wa.me links are made", () => {
	assert.equal(button.buildEmailButtonHref("link", "example.com/pricing"), "https://example.com/pricing");
	assert.equal(button.buildEmailButtonHref("link", "http://example.com"), "http://example.com/");
	assert.equal(button.buildEmailButtonHref("link", "javascript:alert(1)"), null);
	assert.equal(button.buildEmailButtonHref("link", "data:text/html,hi"), null);
	assert.equal(button.buildEmailButtonHref("link", "not a url"), null);
	assert.equal(button.buildEmailButtonHref("link", "intranet"), null);
	assert.equal(button.buildEmailButtonHref("email", "sales@example.com", "Demo please"), "mailto:sales@example.com?subject=Demo%20please");
	assert.equal(button.buildEmailButtonHref("email", "sales@example"), null);
	assert.equal(button.buildEmailButtonHref("email", "a@b.com?bcc=x@y.com"), null);
	assert.equal(button.buildEmailButtonHref("phone", "+92 300 123-4567"), "tel:+923001234567");
	assert.equal(button.buildEmailButtonHref("phone", "call me"), null);
	assert.equal(button.buildEmailButtonHref("whatsapp", "+92 300 1234567", "Hi, I saw your email"), "https://wa.me/923001234567?text=Hi%2C%20I%20saw%20your%20email");
	assert.equal(button.buildEmailButtonHref("whatsapp", "123"), null);
	assert.equal(button.buildEmailButtonHref("link", "   "), null);
});

test("a filled button is email-safe markup with the label escaped", () => {
	const html = button.renderEmailButtonHtml({ ...base, target: "example.com", label: `Buy <now> & "save"` });
	assert.match(html, /^<table role="presentation" width="100%"/);
	assert.match(html, /href="https:\/\/example\.com\/"/);
	assert.match(html, /bgcolor="#1a73e8"/);
	assert.match(html, /Buy &lt;now&gt; &amp; &quot;save&quot;/);
	assert.doesNotMatch(html, /<script|class=|<!--/);
	// White text on the blue default for contrast.
	assert.match(html, /color:#ffffff/);
});

test("styles, colours, sizes, corners, alignment and width are applied", () => {
	const outline = button.renderEmailButtonHtml({ ...base, target: "example.com", variant: "outline", color: "#d93025", shape: "pill", align: "center", size: "lg" });
	assert.match(outline, /border:2px solid #d93025/);
	assert.match(outline, /bgcolor="#ffffff"/);
	assert.match(outline, /color:#d93025/);
	assert.match(outline, /border-radius:999px/);
	assert.match(outline, /<td align="center">/);
	assert.match(outline, /font-size:17px/);

	const soft = button.renderEmailButtonHtml({ ...base, target: "example.com", variant: "soft", color: "#111111" });
	assert.match(soft, /bgcolor="#dedede"/);

	const full = button.renderEmailButtonHtml({ ...base, target: "example.com", fullWidth: true, textColor: "#ffff00", bold: false });
	assert.match(full, /width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;width:100%;"/);
	assert.match(full, /display:block/);
	assert.match(full, /color:#ffff00/);
	assert.match(full, /font-weight:normal/);

	const text = button.renderEmailButtonHtml({ ...base, kind: "phone", target: "+923001234567", variant: "text", align: "right" });
	assert.match(text, /<td align="right"/);
	assert.match(text, /href="tel:\+923001234567"/);
	assert.match(text, /Call now &rarr;/);
	assert.match(text, /text-decoration:underline/);
});

test("invalid links give no button; bad options fall back to safe values", () => {
	assert.equal(button.renderEmailButtonHtml({ ...base, target: "javascript:alert(1)" }), null);
	const html = button.renderEmailButtonHtml({ ...base, target: "example.com", color: "red;background:url(x)", variant: "weird", size: "xxl" });
	assert.match(html, /bgcolor="#1a73e8"/);
	assert.doesNotMatch(html, /url\(x\)/);
	assert.deepEqual(button.normalizeEmailButton({ kind: "fax" }).kind, "link");
});

test("outbound mail is wrapped in the company layout only when the sender asks for it", () => {
	const send = readFileSync(join(root, "src/lib/email/send.ts"), "utf8");
	assert.match(send, /const branded = !input\.brandLayout \|\| input\.skipBranding\s*\n?\s*\? \{ html: input\.html, text: input\.text, attachments \}/);
	const form = readFileSync(join(root, "src/components/compose/compose-form.tsx"), "utf8");
	assert.match(form, /brandLayout: bodyMode === "html" && brandLayout && companyLayoutAvailable/);
});

test("a saved copy of the stock layout still counts as the stock layout", async () => {
	const sanitizer = await load("src/lib/email/html-fragment-sanitizer.ts", "fragment-sanitizer", { packages: "external" });
	const template = await load("src/lib/branding/email-template.ts", "email-template");
	const saved = sanitizer.sanitizeHtmlFragment(template.DEFAULT_EMAIL_TEMPLATE_HTML, { allowTemplatePlaceholders: true });
	// Saving drops the document wrapper, which is why the old raw comparison never matched.
	assert.notEqual(saved.replace(/\s+/g, ""), template.DEFAULT_EMAIL_TEMPLATE_HTML.replace(/\s+/g, ""));
	const normalize = (value) => sanitizer.sanitizeHtmlFragment(value, { allowTemplatePlaceholders: true }).replace(/\s+/g, "");
	assert.equal(normalize(saved), normalize(template.DEFAULT_EMAIL_TEMPLATE_HTML));
	const branding = readFileSync(join(root, "src/lib/branding/email.ts"), "utf8");
	assert.match(branding, /const normalize = \(value: string\) => sanitizeEmailTemplateHtml\(value\)\.replace/);
});

test("filled buttons pick a readable label colour", () => {
	assert.equal(button.buttonTextColorOn("#1a73e8"), "#ffffff");
	assert.equal(button.buttonTextColorOn("#111111"), "#ffffff");
	assert.equal(button.buttonTextColorOn("#25d366"), "#111111");
	assert.equal(button.buttonTextColorOn("#f29900"), "#111111");
	assert.equal(button.buttonTextColorOn("#ffffff"), "#111111");
});
