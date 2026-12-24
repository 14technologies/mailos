import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-reminder-delivery-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

await build({
	entryPoints: {
		reminders: join(root, "src/lib/calendar/reminders.ts"),
		native: join(root, "src/lib/push/native.ts"),
		database: join(root, "server/runtime/sqlite-database.ts"),
		migrate: join(root, "server/runtime/migrate.ts"),
	},
	outdir: outDir,
	outExtension: { ".js": ".mjs" },
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	external: ["better-sqlite3", "drizzle-orm", "drizzle-orm/*"],
	logLevel: "silent",
});
const load = (name) => import(pathToFileURL(join(outDir, `${name}.mjs`)).href);
const { runCalendarReminders } = await load("reminders");
const native = await load("native");
const { SqliteDatabase } = await load("database");
const { applyMigrations } = await load("migrate");

const MINUTE = 60_000;
const START = new Date("2026-11-02T14:00:00Z");
const at = (minutes) => new Date(START.getTime() + minutes * MINUTE);
const seconds = (date) => Math.floor(date.getTime() / 1000);

async function fixture(t) {
	const database = new SqliteDatabase(join(outDir, `${crypto.randomUUID()}.sqlite`));
	t.after(() => database.db.close());
	await applyMigrations(database, join(root, "drizzle/migrations"));
	database.db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u1', 'kevin@example.com', 'Kevin', 'x', 1)").run();
	const received = [];
	const env = {
		DB: database,
		REALTIME: { getByName: (userId) => ({ fetch: async (_url, init) => { received.push({ userId, ...JSON.parse(init.body) }); return new Response(null, { status: 204 }); } }) },
	};
	const addEvent = (id, minutes, { repeat = "none", updated = at(-600) } = {}) => database.db.prepare(
		"INSERT INTO calendar_events (id, user_id, title, location, repeat, time_zone, starts_at, ends_at, reminder_minutes, created_at, updated_at) VALUES (?, 'u1', 'Standup', 'Room 4', ?, 'UTC', ?, ?, ?, ?, ?)",
	).run(id, repeat, seconds(START), seconds(at(30)), minutes, seconds(updated), seconds(updated));
	return { env, received, addEvent };
}

test("a reminder at the time of the event fires once, on the run at or after the start", async (t) => {
	const { env, received, addEvent } = await fixture(t);
	addEvent("evt_a", 0);
	await runCalendarReminders(env, at(-5));
	assert.equal(received.length, 0, "not before the event");
	await runCalendarReminders(env, at(0));
	await runCalendarReminders(env, at(5));
	assert.equal(received.length, 1);
	assert.deepEqual(received[0], {
		userId: "u1", type: "calendar_reminder", eventId: "evt_a", title: "Standup", startsAt: START.toISOString(),
		timeZone: "UTC", location: "Room 4", url: "/calendar?event=evt_a", summary: "Mon, Nov 2, 2:00 PM · Room 4",
	});
});

test("a late run still delivers once, a very late one stays quiet", async (t) => {
	const { env, received, addEvent } = await fixture(t);
	addEvent("evt_a", 10);
	await runCalendarReminders(env, at(12));
	await runCalendarReminders(env, at(17));
	assert.equal(received.length, 1);
	addEvent("evt_b", 10);
	await runCalendarReminders(env, at(45));
	assert.equal(received.length, 1);
});

test("an event saved after it began is not reminded of", async (t) => {
	const { env, received, addEvent } = await fixture(t);
	addEvent("evt_a", 0, { updated: at(3) });
	await runCalendarReminders(env, at(5));
	assert.equal(received.length, 0);
});

test("every occurrence of a repeating event gets its own reminder", async (t) => {
	const { env, received, addEvent } = await fixture(t);
	addEvent("evt_a", 0, { repeat: "daily" });
	const day = 24 * 60;
	for (const minutes of [0, 5, day, day + 5]) await runCalendarReminders(env, at(minutes));
	assert.deepEqual(received.map((item) => item.eventId), [`evt_a@${START.getTime()}`, `evt_a@${at(day).getTime()}`]);
});

test("phone reminders keep the event private without previews and never look like an email", () => {
	const reminder = { type: "calendar_reminder", eventId: "evt_a", title: "Board", startsAt: START.toISOString(), timeZone: "UTC", location: "", url: "/calendar", summary: "Mon" };
	const open = native.fcmReminderMessage({ previews: true, clientRef: "https://mail.example.com/" }, reminder);
	assert.equal(open.data.title, "Board");
	assert.equal(open.data.url, "https://mail.example.com/calendar");
	assert.equal("messageId" in open.data, false);
	const closed = native.fcmReminderMessage({ previews: false, clientRef: null }, reminder);
	assert.equal(JSON.stringify(closed).includes("Board"), false);
});
