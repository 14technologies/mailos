import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-ics-"));
after(() => rmSync(outDir, { recursive: true, force: true }));
await build({ entryPoints: [join(root, "src/lib/calendar/ics.ts")], outfile: join(outDir, "ics.mjs"), bundle: true, platform: "node", format: "esm", target: "node22", tsconfig: join(root, "tsconfig.json"), logLevel: "silent" });
const ics = await import(pathToFileURL(join(outDir, "ics.mjs")).href);

const event = (extra = {}) => ({
	id: "evt_1", userId: "u1", mailboxId: "mb1", title: "Plan", description: "", location: "", attendees: "[]", color: "", repeat: "none", repeatDays: "[]",
	repeatAnchorDay: null, repeatUntil: null, excludedOccurrences: "[]", timeZone: "Europe/Amsterdam", reminderMinutes: null, lastRemindedStart: null,
	startsAt: new Date("2026-01-14T09:00:00Z"), endsAt: new Date("2026-01-14T10:00:00Z"), createdAt: new Date("2026-01-01T00:00:00Z"), updatedAt: new Date("2026-01-01T00:01:30Z"), ...extra,
});
const raw = (row, extra = {}) => Buffer.from(ics.createCalendarInvitation({ event: row, method: "REQUEST", organizer: { address: "kevin@example.com", name: 'Kevin "K"; Ltd' }, attendee: "anna@example.org", now: new Date("2026-01-02T03:04:05Z"), ...extra })).toString();
const lines = (row, extra) => raw(row, extra).replace(/\r\n /g, "").trimEnd().split("\r\n");
const has = (list, line) => assert.ok(list.includes(line), `${line}\nnot in\n${list.join("\n")}`);

test("a single event uses UTC times and names organizer, guest and version", () => {
	const list = lines(event());
	for (const line of ["METHOD:REQUEST", "UID:evt_1@mailos", "DTSTAMP:20260102T030405Z", "SEQUENCE:90", "STATUS:CONFIRMED", "DTSTART:20260114T090000Z", "DTEND:20260114T100000Z",
		"ORGANIZER;CN=\"Kevin  K ; Ltd\":mailto:kevin@example.com"]) has(list, line);
	assert.equal(list.some((line) => /^(RRULE|BEGIN:VTIMEZONE)/.test(line)), false);
	assert.ok(raw(event()).endsWith("END:VCALENDAR\r\n"));
});

test("text is escaped and cannot add lines", () => {
	const list = lines(event({ title: "A, B; C\\D", description: "one\r\ntwo\rBEGIN:VALARM\u0007", location: "x\nATTENDEE:mailto:evil@example.com" }));
	has(list, "SUMMARY:A\\, B\\; C\\\\D");
	has(list, "DESCRIPTION:one\\ntwo\\nBEGIN:VALARM");
	has(list, "LOCATION:x\\nATTENDEE:mailto:evil@example.com");
});

test("long lines fold at 75 bytes without splitting characters", () => {
	const title = "Überprüfung 会議 🎉 ".repeat(20).trim();
	const text = raw(event({ title }));
	for (const line of text.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, line);
	assert.equal(text.includes("\ufffd"), false);
	assert.ok(text.replace(/\r\n /g, "").includes(`SUMMARY:${title}`));
});

test("a repeating event keeps its local time, with its rule, end and skipped dates", () => {
	const list = lines(event({ repeat: "weekly", repeatUntil: new Date("2026-06-01T00:00:00Z"), excludedOccurrences: JSON.stringify([Date.parse("2026-04-08T08:00:00Z")]) }));
	for (const line of ["BEGIN:VTIMEZONE", "TZID:Europe/Amsterdam", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200",
		"DTSTART;TZID=Europe/Amsterdam:20260114T100000", "DTEND;TZID=Europe/Amsterdam:20260114T110000", "RRULE:FREQ=WEEKLY;UNTIL=20260531T235959Z", "EXDATE;TZID=Europe/Amsterdam:20260408T100000"]) has(list, line);
	assert.ok(list.indexOf("END:VTIMEZONE") < list.indexOf("BEGIN:VEVENT"));
});

test("each repeat choice becomes the matching rule", () => {
	const rule = (extra) => lines(event({ timeZone: "UTC", ...extra })).find((line) => line.startsWith("RRULE:"));
	assert.equal(rule({ repeat: "daily" }), "RRULE:FREQ=DAILY");
	assert.equal(rule({ repeat: "weekdays", repeatDays: "[1,3,5]" }), "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR");
	assert.equal(rule({ repeat: "monthly", repeatAnchorDay: 14 }), "RRULE:FREQ=MONTHLY;BYMONTHDAY=14");
	const last = { startsAt: new Date("2026-01-30T09:00:00Z"), endsAt: new Date("2026-01-30T10:00:00Z") };
	assert.equal(rule({ repeat: "monthly", repeatAnchorDay: 30, ...last }), "RRULE:FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1");
	assert.equal(rule({ repeat: "monthly", repeatAnchorDay: 31, startsAt: new Date("2026-01-31T09:00:00Z"), endsAt: new Date("2026-01-31T10:00:00Z") }), "RRULE:FREQ=MONTHLY;BYMONTHDAY=-1");
	// Wednesday 14 January is not a chosen day: the file starts on the first real date.
	has(lines(event({ timeZone: "UTC", repeat: "weekdays", repeatDays: "[5]" })), "DTSTART:20260116T090000Z");
});

test("time zones without clock changes and south of the equator are described too", () => {
	const tokyo = lines(event({ timeZone: "Asia/Tokyo", repeat: "daily" }));
	has(tokyo, "TZOFFSETTO:+0900");
	assert.equal(tokyo.includes("BEGIN:DAYLIGHT"), false);
	const sydney = lines(event({ timeZone: "Australia/Sydney", repeat: "daily" }));
	has(sydney, "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=1SU");
	has(sydney, "RRULE:FREQ=YEARLY;BYMONTH=4;BYDAY=1SU");
	has(sydney, "TZOFFSETTO:+1100");
});

test("a cancellation keeps the ID and says so", () => {
	const list = lines(event(), { method: "CANCEL" });
	for (const line of ["METHOD:CANCEL", "UID:evt_1@mailos", "STATUS:CANCELLED"]) has(list, line);
});

test("a zone written as a fixed offset is quoted, because it has a colon", () => {
	const list = lines(event({ timeZone: "+05:30", repeat: "daily" }));
	has(list, "TZID:+05:30");
	has(list, 'DTSTART;TZID="+05:30":20260114T143000');
});
