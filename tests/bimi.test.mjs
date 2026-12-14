import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-bimi-"));
after(() => rmSync(directory, { recursive: true, force: true }));

await build({
	entryPoints: [join(root, "src/lib/domains/bimi.ts")],
	outfile: join(directory, "bimi.mjs"),
	bundle: true,
	format: "esm",
	platform: "neutral",
	logLevel: "silent",
});
const bimi = await import(pathToFileURL(join(directory, "bimi.mjs")).href);

function profileOf(svg) {
	return {
		tinyPs: /<svg[^>]*version="1\.2"[^>]*baseProfile="tiny-ps"/.test(svg),
		title: svg.match(/<title>([^<]*)<\/title>/)?.[1],
		viewBox: svg.match(/viewBox="([^"]+)"/)?.[1],
	};
}

test("an Illustrator export with a class stylesheet becomes SVG Tiny PS", () => {
	const input = `<?xml version="1.0" encoding="utf-8"?>
<!-- Generator: Adobe Illustrator 28.0 -->
<svg version="1.1" id="Layer_1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px" viewBox="0 0 200 100" style="enable-background:new 0 0 200 100;" xml:space="preserve">
<style type="text/css">
	.st0{fill:#0F766E;}
	.st1{fill:#FFFFFF;stroke:#053F3B;stroke-width:2;}
</style>
<rect class="st0" width="200" height="100"/>
<circle class="st1" cx="100" cy="50" r="30"/>
</svg>`;
	const result = bimi.prepareBimiSvg(input, "Northwind Ltd");
	assert.equal(result.ok, true);
	const profile = profileOf(result.svg);
	assert.equal(profile.tinyPs, true);
	assert.equal(profile.title, "Northwind Ltd");
	assert.equal(profile.viewBox, "0 -50 200 200", "a wide logo is padded to a square, centred");
	assert.match(result.svg, /<rect width="200" height="100" fill="#0F766E"\/>/);
	assert.match(result.svg, /<circle cx="100" cy="50" r="30" fill="#FFFFFF" stroke="#053F3B" stroke-width="2"\/>/);
	assert.doesNotMatch(result.svg, /class=|style=|<style|x="0px"|enable-background|Illustrator/);
});

test("an Inkscape export drops editor data and keeps gradients", () => {
	const input = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" width="64" height="64">
<sodipodi:namedview id="nv" pagecolor="#ffffff"><inkscape:grid id="g1"/></sodipodi:namedview>
<metadata><rdf>junk</rdf></metadata>
<defs><linearGradient id="grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:#0F766E"/><stop offset="1" stop-color="#053F3B"/></linearGradient></defs>
<path inkscape:label="mark" d="M0 0H64V64H0Z" style="fill:url(#grad);opacity:1"/>
</svg>`;
	const result = bimi.prepareBimiSvg(input, "Example");
	assert.equal(result.ok, true);
	assert.equal(profileOf(result.svg).viewBox, "0 0 64 64", "width and height become a viewBox");
	assert.match(result.svg, /<linearGradient id="grad" x1="0" y1="0" x2="1" y2="1">/);
	assert.match(result.svg, /<stop offset="0" stop-color="#0F766E"\/>/);
	assert.match(result.svg, /<path d="M0 0H64V64H0Z" fill="url\(#grad\)" opacity="1"\/>/);
	assert.doesNotMatch(result.svg, /sodipodi|inkscape|metadata|rdf|junk/);
});

test("the brand name replaces the file's own title and is escaped", () => {
	const input = `<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg"><title>Untitled-1</title><rect width="10" height="10"/></svg>`;
	const result = bimi.prepareBimiSvg(input, "Smith & Sons <Ltd>");
	assert.equal(result.ok, true);
	assert.equal(profileOf(result.svg).title, "Smith &amp; Sons &lt;Ltd&gt;");
	assert.equal((result.svg.match(/<title>/g) ?? []).length, 1);
});

test("unsafe or unsupported logos are refused with a reason", () => {
	const cases = [
		["", "empty"],
		["<html><body>no</body></html>", "notSvg"],
		[`<svg viewBox="0 0 1 1"><image href="logo.png"/></svg>`, "raster"],
		[`<svg viewBox="0 0 1 1"><script>alert(1)</script></svg>`, "script"],
		[`<svg viewBox="0 0 1 1"><rect onclick="x()" width="1" height="1"/></svg>`, "script"],
		[`<svg viewBox="0 0 1 1"><use href="https://evil.example/a.svg#x"/></svg>`, "external"],
		[`<svg viewBox="0 0 1 1"><rect fill="url(https://evil.example/p)" width="1" height="1"/></svg>`, "external"],
		[`<svg viewBox="0 0 1 1"><rect fill="url(#missing)" width="1" height="1"/></svg>`, "external"],
		[`<svg viewBox="0 0 1 1"><filter id="f"><feGaussianBlur/></filter></svg>`, "unsupported"],
		[`<svg viewBox="0 0 1 1"><clipPath id="c"><rect width="1" height="1"/></clipPath></svg>`, "unsupported"],
		[`<svg viewBox="0 0 1 1"><style>rect{fill:red}</style><rect width="1" height="1"/></svg>`, "stylesheet"],
		[`<svg><rect width="1" height="1"/></svg>`, "noSize"],
	];
	for (const [input, error] of cases) {
		const result = bimi.prepareBimiSvg(input, "Example");
		assert.equal(result.ok, false, input);
		assert.equal(result.error, error, input);
	}
});

test("a logo larger than 32 KB after cleaning is refused", () => {
	const paths = Array.from({ length: 900 }, (_, i) => `<rect x="${i}" y="${i}" width="10" height="10" fill="#0F766E"/>`).join("");
	const result = bimi.prepareBimiSvg(`<svg viewBox="0 0 1000 1000">${paths}</svg>`, "Example");
	assert.equal(result.ok, false);
	assert.equal(result.error, "tooLarge");
});

test("certificates must be PEM certificates without private keys", () => {
	const cert = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
	assert.equal(bimi.isBimiCertificate(cert), true);
	assert.equal(bimi.isBimiCertificate(`${cert}-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----`), false);
	assert.equal(bimi.isBimiCertificate("hello"), false);
});

test("BIMI record and DMARC policy helpers", () => {
	assert.equal(
		bimi.bimiRecordValue("https://mail.example.com/bimi/example.com.svg"),
		"v=BIMI1; l=https://mail.example.com/bimi/example.com.svg; a=;",
	);
	assert.equal(
		bimi.bimiRecordValue("https://m.example.com/l.svg", "https://m.example.com/c.pem"),
		"v=BIMI1; l=https://m.example.com/l.svg; a=https://m.example.com/c.pem;",
	);

	assert.deepEqual(bimi.parseDmarc("v=DMARC1; p=none;"), { policy: "none", pct: 100, raw: "v=DMARC1; p=none;" });
	assert.equal(bimi.dmarcAllowsBimi(bimi.parseDmarc("v=DMARC1; p=none")), false);
	assert.equal(bimi.dmarcAllowsBimi(bimi.parseDmarc("v=DMARC1; p=quarantine; pct=50")), false);
	assert.equal(bimi.dmarcAllowsBimi(bimi.parseDmarc("v=DMARC1; p=quarantine")), true);
	assert.equal(bimi.dmarcAllowsBimi(bimi.parseDmarc("v=DMARC1; p=reject; rua=mailto:d@example.com")), true);
	assert.equal(bimi.dmarcAllowsBimi(bimi.parseDmarc(null)), false);

	assert.equal(bimi.enforcedDmarcRecord("v=DMARC1; p=none;"), "v=DMARC1; p=quarantine");
	assert.equal(
		bimi.enforcedDmarcRecord("v=DMARC1; p=none; pct=20; rua=mailto:d@example.com"),
		"v=DMARC1; p=quarantine; rua=mailto:d@example.com",
		"reports are kept, the partial percentage is dropped",
	);
	assert.equal(bimi.enforcedDmarcRecord("v=DMARC1; p=reject"), "v=DMARC1; p=reject", "a stricter policy is never weakened");
	assert.equal(bimi.enforcedDmarcRecord(null), "v=DMARC1; p=quarantine");
});
