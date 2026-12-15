import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateRawSync } from "node:zlib";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-campaigns-"));
after(() => rmSync(directory, { recursive: true, force: true }));

async function load(name) {
	await build({
		entryPoints: [join(root, `src/lib/campaigns/${name}.ts`)],
		outfile: join(directory, `${name}.mjs`),
		bundle: true,
		format: "esm",
		platform: "neutral",
		logLevel: "silent",
	});
	return import(pathToFileURL(join(directory, `${name}.mjs`)).href);
}

const schedule = await load("schedule");
const merge = await load("merge");
const sheet = await load("spreadsheet");

const base = { ...schedule.DEFAULT_SCHEDULE, timeZone: "Europe/London", windowStart: "09:00", windowEnd: "17:00", days: [1, 2, 3, 4, 5], minGapSeconds: 120, maxGapSeconds: 120, dailyLimit: 3 };
const none = () => 0;

test("a send outside the window waits for the next opening, in the campaign's time zone", () => {
	// Monday 14 Dec 2026, 07:30 in London (UTC+0 in winter).
	const at = schedule.planNextSend(base, new Date("2026-12-14T07:30:00Z"), null, none);
	assert.equal(at.toISOString(), "2026-12-14T09:00:00.000Z");
	// Friday 18:00 moves to Monday 09:00.
	const weekend = schedule.planNextSend(base, new Date("2026-12-18T18:00:00Z"), null, none);
	assert.equal(weekend.toISOString(), "2026-12-21T09:00:00.000Z");
	// Dubai is UTC+4: 09:00 local is 05:00 UTC.
	const dubai = schedule.planNextSend({ ...base, timeZone: "Asia/Dubai" }, new Date("2026-12-14T03:00:00Z"), null, none);
	assert.equal(dubai.toISOString(), "2026-12-14T05:00:00.000Z");
});

test("the gap between messages and the start time are respected", () => {
	const now = new Date("2026-12-14T10:00:00Z");
	const second = schedule.planNextSend(base, now, new Date("2026-12-14T10:00:00Z"), none);
	assert.equal(second.toISOString(), "2026-12-14T10:02:00.000Z");
	const later = schedule.planNextSend({ ...base, startAt: "2026-12-16T13:00:00Z" }, now, null, none);
	assert.equal(later.toISOString(), "2026-12-16T13:00:00.000Z");
	const random = schedule.randomGapSeconds({ ...base, minGapSeconds: 60, maxGapSeconds: 180 }, () => 0.5);
	assert.equal(random, 120);
});

test("the daily limit moves the rest to the next allowed day", () => {
	const counts = new Map();
	const countOnDay = (day) => counts.get(day.getTime()) ?? 0;
	let previous = null;
	const times = [];
	for (let i = 0; i < 5; i++) {
		const at = schedule.planNextSend(base, new Date("2026-12-18T09:00:00Z"), previous, countOnDay);
		const day = schedule.localDayStart(at, base.timeZone).getTime();
		counts.set(day, (counts.get(day) ?? 0) + 1);
		times.push(at.toISOString());
		previous = at;
	}
	// Three on Friday, then Monday (Saturday and Sunday are not sending days).
	assert.deepEqual(times, [
		"2026-12-18T09:00:00.000Z", "2026-12-18T09:02:00.000Z", "2026-12-18T09:04:00.000Z",
		"2026-12-21T09:00:00.000Z", "2026-12-21T09:02:00.000Z",
	]);
});

test("summer time is handled", () => {
	// London is UTC+1 in July.
	const at = schedule.planNextSend(base, new Date("2026-07-06T06:00:00Z"), null, none);
	assert.equal(at.toISOString(), "2026-07-06T08:00:00.000Z");
});

test("stored settings are clamped to safe values", () => {
	const s = schedule.normalizeSchedule({ timeZone: "Not/AZone", dailyLimit: 999999, minGapSeconds: 1, maxGapSeconds: 0, days: [9, 1, 1], windowStart: "25:00" });
	assert.equal(s.timeZone, "UTC");
	assert.equal(s.dailyLimit, schedule.SCHEDULE_LIMITS.maxDailyLimit);
	assert.equal(s.minGapSeconds, schedule.SCHEDULE_LIMITS.minGapSeconds);
	assert.ok(s.maxGapSeconds >= s.minGapSeconds);
	assert.deepEqual(s.days, [1]);
	assert.equal(s.windowStart, "09:00");
});

test("merge fields match column names loosely and use fallbacks", () => {
	const row = { "First name": "Ayla", Company: "", "Website URL": "https://example.org" };
	assert.equal(merge.renderTemplate("Hi {{first_name}}, about {{ Company | your team }} at {{website url}}", row), "Hi Ayla, about your team at https://example.org");
	assert.deepEqual(merge.missingFields("{{First Name}} {{City}} {{Region|there}} {{unsubscribe_url}}", ["first name"]), ["City"]);
});

test("the body is sent as safe HTML with a one-click unsubscribe footer", () => {
	const message = merge.renderMessage("Hello {{name}}", "Hi {{name}},\n\n<b>Not bold</b> see https://example.org/x.\nBye", { name: "Sam" }, { unsubscribeUrl: "https://mail.example.com/unsubscribe/abc" });
	assert.equal(message.subject, "Hello Sam");
	assert.match(message.html, /&lt;b&gt;Not bold&lt;\/b&gt;/);
	assert.match(message.html, /<a href="https:\/\/example.org\/x">https:\/\/example.org\/x<\/a>\./);
	assert.match(message.text, /unsubscribe\/abc$/);
	const placed = merge.renderMessage("S", "Leave: {{unsubscribe_url}}", {}, { unsubscribeUrl: "https://u/1" });
	assert.equal(placed.text, "Leave: https://u/1");
});

test("addresses are cleaned and checked", () => {
	assert.equal(merge.cleanEmail(" Sam Lee <SAM@Example.COM> "), "sam@example.com");
	assert.equal(merge.cleanEmail("mailto:info@example.org"), "info@example.org");
	assert.ok(merge.isValidRecipientEmail("info@example.co.uk"));
	assert.ok(!merge.isValidRecipientEmail("not an email"));
	assert.ok(!merge.isValidRecipientEmail("a@b"));
});

test("CSV with quotes, new lines, semicolons and a byte-order mark", () => {
	const grid = sheet.parseCsv("﻿Email;Name;Note\r\na@x.com;\"Lee; Sam\";\"line 1\nline \"\"2\"\"\"\r\n\r\nb@x.com;Bo;\n");
	assert.deepEqual(grid, [["Email", "Name", "Note"], ["a@x.com", "Lee; Sam", "line 1\nline \"2\""], ["b@x.com", "Bo", ""]]);
	const data = sheet.gridToSheet([["Email", "", "Email"], ["a@x.com", "1", "c@x.com"]]);
	assert.deepEqual(data.columns, ["Email", "Column 2", "Email 2"]);
	assert.equal(data.rows[0]["Email 2"], "c@x.com");
});

function zip(files) {
	const local = [];
	const central = [];
	let offset = 0;
	for (const [name, text] of Object.entries(files)) {
		const nameBytes = Buffer.from(name);
		const data = deflateRawSync(Buffer.from(text));
		const header = Buffer.alloc(30);
		header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(8, 8);
		header.writeUInt32LE(data.length, 18); header.writeUInt32LE(Buffer.byteLength(text), 22); header.writeUInt16LE(nameBytes.length, 26);
		local.push(header, nameBytes, data);
		const entry = Buffer.alloc(46);
		entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(8, 10);
		entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(Buffer.byteLength(text), 24); entry.writeUInt16LE(nameBytes.length, 28); entry.writeUInt32LE(offset, 42);
		central.push(entry, nameBytes);
		offset += 30 + nameBytes.length + data.length;
	}
	const centralBuffer = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
	end.writeUInt32LE(centralBuffer.length, 12); end.writeUInt32LE(offset, 16);
	return Buffer.concat([...local, centralBuffer, end]);
}

test("an XLSX file is read from its first sheet, with shared strings, inline text and dates", async () => {
	const file = zip({
		"xl/workbook.xml": `<workbook xmlns:r="r"><sheets><sheet name="Leads" sheetId="1" r:id="rId7"/></sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId7" Type="ws" Target="worksheets/leads.xml"/></Relationships>`,
		"xl/sharedStrings.xml": `<sst><si><t>Email</t></si><si><t>Company</t></si><si><r><t>Acme </t></r><r><t>&amp; Co</t></r></si><si><t>Joined</t></si></sst>`,
		"xl/styles.xml": `<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`,
		"xl/worksheets/leads.xml": `<worksheet><sheetData>
			<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="s"><v>3</v></c></row>
			<row r="2"><c r="A2" t="inlineStr"><is><t>info@acme.test</t></is></c><c r="B2" t="s"><v>2</v></c><c r="D2" s="1"><v>46000</v></c></row>
		</sheetData></worksheet>`,
	});
	const data = await sheet.readSpreadsheet({ name: "leads.xlsx", arrayBuffer: async () => file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) });
	assert.deepEqual(data.columns, ["Email", "Company", "Column 3", "Joined"]);
	assert.deepEqual(data.rows[0], { Email: "info@acme.test", Company: "Acme & Co", "Column 3": "", Joined: "2025-12-09" });
});

test("old binary .xls files are refused with a clear reason", async () => {
	await assert.rejects(sheet.readSpreadsheet({ name: "old.xls", arrayBuffer: async () => new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]).buffer }), /old-excel/);
});

test("the downloadable templates read back as the same list", async () => {
	const csv = sheet.gridToCsv(sheet.TEMPLATE_GRID);
	assert.deepEqual(sheet.parseCsv(csv), sheet.TEMPLATE_GRID.map((row) => row.map((cell) => cell)).filter((row) => row.some((c) => c)));
	const xlsx = sheet.gridToXlsx([["Email", "Name, with comma"], ["a@example.com", "Zoë & <Co>"]]);
	assert.deepEqual(await sheet.parseXlsx(xlsx.buffer), [["Email", "Name, with comma"], ["a@example.com", "Zoë & <Co>"]]);
	const read = await sheet.readSpreadsheet({ name: "template.xlsx", arrayBuffer: async () => sheet.gridToXlsx(sheet.TEMPLATE_GRID).buffer });
	assert.deepEqual(read.columns, sheet.TEMPLATE_GRID[0]);
	assert.equal(read.rows.length, sheet.TEMPLATE_GRID.length - 1);
});

test("a designed email has the logo, heading, button and footer, and every merged value is escaped", async () => {
	const design = await load("design");
	const d = design.normalizeDesign({ style: "designed", heading: "Hi {{Company}}", preheader: "Quick note", buttonText: "Book {{Name|now}}", buttonUrl: "https://example.com/book?id={{Id}}", accent: "#FFCC00", footer: "Example Ltd\n1 Main Street" });
	const row = { email: "a@example.com", Company: "<b>Acme</b> & Co", Name: "Ana", Id: "42" };
	const out = merge.renderMessage("Hello", "Thanks **a lot**.\n\nSee https://example.org", row, { design: d, logoUrl: "https://mail.example.com/api/branding/email-logo", logoAlt: "Example", unsubscribeUrl: "https://mail.example.com/unsubscribe/t1" });
	assert.match(out.html, /^<!DOCTYPE html>/);
	assert.match(out.html, /role="presentation"/);
	assert.match(out.html, /<img src="https:\/\/mail\.example\.com\/api\/branding\/email-logo" alt="Example"/);
	assert.match(out.html, /<h1[^>]*>Hi &lt;b&gt;Acme&lt;\/b&gt; &amp; Co<\/h1>/);
	assert.ok(!out.html.includes("<b>Acme</b>"));
	assert.match(out.html, /href="https:\/\/example\.com\/book\?id=42"[^>]*>Book Ana<\/a>/);
	assert.match(out.html, /v:roundrect/, "Outlook gets a drawn button");
	// A light button colour gets dark text.
	assert.match(out.html, /color:#111111;text-decoration:none;border-radius:8px;background-color:#ffcc00/);
	assert.match(out.html, /<strong>a lot<\/strong>/);
	assert.match(out.html, /Quick note/);
	assert.match(out.html, /Example Ltd<br>1 Main Street/);
	assert.match(out.html, /href="https:\/\/mail\.example\.com\/unsubscribe\/t1"[^>]*>Unsubscribe<\/a>/);
	assert.equal(out.text, "Hi <b>Acme</b> & Co\n\nThanks **a lot**.\n\nSee https://example.org\n\nBook Ana: https://example.com/book?id=42\n\n--\nExample Ltd\n1 Main Street\nDon't want these emails? https://mail.example.com/unsubscribe/t1");
});

test("a designed email drops unsafe button links and leaves out empty parts", async () => {
	const design = await load("design");
	assert.equal(design.safeButtonUrl("javascript:alert(1)"), null);
	assert.equal(design.safeButtonUrl("data:text/html,hi"), null);
	assert.equal(design.safeButtonUrl("mailto:sales@example.com"), "mailto:sales@example.com");
	assert.equal(design.normalizeDesign({ accent: "red" }).accent, "#111111");
	assert.equal(design.normalizeDesign({}).style, "plain");
	const d = design.normalizeDesign({ style: "designed", logo: false, buttonText: "Open", buttonUrl: "{{Link}}" });
	const out = merge.renderMessage("S", "Body", { Link: "javascript:alert(1)" }, { design: d, logoUrl: "https://x.example/logo" });
	assert.ok(!out.html.includes("javascript:"));
	assert.ok(!out.html.includes("<img"));
	assert.ok(!out.html.includes("<h1"));
	assert.ok(!out.text.includes("Open:"));
	// Plain campaigns are unchanged.
	const plain = merge.renderMessage("S", "Body", {}, { design: design.normalizeDesign({}) });
	assert.equal(plain.html, '<p style="margin:0 0 1em">Body</p>');
});
