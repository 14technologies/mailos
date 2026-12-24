import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-reminder-alerts-"));
after(() => rmSync(outDir, { recursive: true, force: true }));
await build({ entryPoints: [join(root, "src/hooks/message-realtime-utils.ts")], outfile: join(outDir, "utils.mjs"), bundle: true, platform: "node", format: "esm", target: "node22", tsconfig: join(root, "tsconfig.json"), logLevel: "silent" });
const { parseCalendarReminderEvent, parseNewMessageEvent } = await import(pathToFileURL(join(outDir, "utils.mjs")).href);

const reminder = { type: "calendar_reminder", eventId: "evt_a@1", title: "Standup", startsAt: "2026-11-02T14:00:00.000Z", location: "Room 4", url: "/calendar?event=evt_a%401" };

test("an open window reads a reminder and only follows links inside the app", () => {
	assert.deepEqual(parseCalendarReminderEvent(JSON.stringify({ ...reminder, summary: "x" })), reminder);
	for (const url of ["https://evil.example", "//evil.example", "javascript:alert(1)", undefined]) assert.equal(parseCalendarReminderEvent(JSON.stringify({ ...reminder, url })).url, "/calendar");
	for (const value of ["not json", "{}", JSON.stringify({ ...reminder, type: "new_message" }), JSON.stringify({ ...reminder, startsAt: "soon" })]) assert.equal(parseCalendarReminderEvent(value), null);
	assert.equal(parseNewMessageEvent(JSON.stringify(reminder)), null, "never shown as an email");
});

test("the service worker shows the reminder time in the device's language", async () => {
	const handlers = {};
	const shown = [];
	const self = {
		addEventListener: (type, handler) => { handlers[type] = handler; },
		navigator: { language: "de-DE" },
		location: { origin: "https://mail.example.com" },
		clients: { matchAll: async () => [] },
		registration: { showNotification: async (title, options) => { shown.push({ title, body: options.body }); } },
	};
	vm.runInNewContext(readFileSync(join(root, "public/sw.js"), "utf8"), { self, Intl, Date, URL, console, caches: {}, fetch: async () => new Response(), clients: self.clients });
	const push = async (payload) => {
		let done;
		handlers.push({ data: { json: () => payload, text: () => JSON.stringify(payload) }, waitUntil: (promise) => { done = promise; } });
		await done;
	};
	await push({ title: "Standup", body: "Mon, Nov 2, 2:00 PM", url: "/calendar", tag: "a", startsAt: reminder.startsAt, timeZone: "UTC", location: "Room 4" });
	await push({ title: "Anna", body: "Offer", url: "/inbox/1", tag: "b" });
	assert.equal(shown.length, 2);
	assert.match(shown[0].body, /^Mo.*14:00.* · Room 4$/);
	assert.equal(shown[1].body, "Offer");
});
