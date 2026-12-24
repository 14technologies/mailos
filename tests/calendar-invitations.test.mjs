import assert from "node:assert/strict";
import test from "node:test";
import { createCalendarFixture } from "./helpers/calendar-mail.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// One fixed moment: a slow run must not make two saves of the same time differ.
const NOW = Math.floor(Date.now() / 1000) * 1000;
const inDays = (days, hours = 0) => new Date(NOW + days * DAY + hours * HOUR);
const input = (extra = {}) => ({ title: "Plan", startsAt: inDays(5).toISOString(), endsAt: inDays(5, 1).toISOString(), timeZone: "Europe/Amsterdam", attendees: ["anna@example.org", "bob@example.net"], mailboxId: "mb1", from: "kevin@example.com", ...extra });
const field = (ics, name) => ics.split("\r\n").find((line) => line.startsWith(name))?.slice(name.length);

test("each guest gets their own invitation, through the normal send path", async (t) => {
	const calendar = await createCalendarFixture(t);
	const { status, body } = await calendar.create(input({ attendees: [" anna@example.org", "ANNA@example.org", "bob@example.net", "nonsense"] }));
	assert.equal(status, 200);
	assert.deepEqual(body.undelivered, ["nonsense"]);
	const mails = calendar.take();
	assert.deepEqual(mails.map((mail) => mail.to).sort(), ["anna@example.org", "bob@example.net"]);
	const anna = mails.find((mail) => mail.to === "anna@example.org");
	assert.equal(anna.subject, "Invitation: Plan");
	assert.match(anna.type, /^text\/calendar;.*method=REQUEST/);
	assert.match(anna.ics, /ORGANIZER;CN="Kevin":mailto:kevin@example\.com/);
	assert.match(anna.ics, /ATTENDEE;[^\r]*RSVP=TRUE[^\r]*:mailto:anna@example\.org/);
	assert.equal(anna.ics.includes("bob@"), false, "guests do not see each other");
	assert.equal(field(anna.ics, "UID:"), `${body.event.id}@mailos`);
	assert.equal(calendar.raw.prepare("SELECT count(*) n FROM messages WHERE direction = 'outbound' AND status = 'sent'").get().n, 2);
	assert.equal(calendar.raw.prepare("SELECT count(*) n FROM audit_logs WHERE action = 'email.send'").get().n, 2);
});

test("one refused address neither fails the save nor stops the others", async (t) => {
	const calendar = await createCalendarFixture(t);
	calendar.refuse.add("anna@example.org");
	const { status, body } = await calendar.create(input());
	assert.equal(status, 200);
	assert.deepEqual(body.undelivered, ["anna@example.org"]);
	assert.deepEqual(calendar.take().map((mail) => mail.to), ["bob@example.net"]);
	assert.equal(calendar.events().length, 1);
});

test("an edit updates kept guests, invites new ones and tells removed ones", async (t) => {
	const calendar = await createCalendarFixture(t);
	const { body: { event } } = await calendar.create(input());
	calendar.take();
	calendar.raw.prepare("UPDATE calendar_events SET created_at = created_at - 60").run();

	await calendar.update(event.id, input({ color: "#dc2626" }));
	assert.equal(calendar.take().length, 0, "guests cannot see the color");

	const { body } = await calendar.update(event.id, input({ location: "Room 4", attendees: ["bob@example.net", "carol@example.com"] }));
	assert.deepEqual(body, { ok: true, undelivered: [] });
	const mails = calendar.take();
	assert.deepEqual(Object.fromEntries(mails.map((mail) => [mail.to, mail.subject])), {
		"carol@example.com": "Invitation: Plan", "bob@example.net": "Updated invitation: Plan", "anna@example.org": "Cancelled: Plan",
	});
	assert.equal(new Set(mails.map((mail) => field(mail.ics, "UID:"))).size, 1);
	for (const mail of mails) assert.ok(Number(field(mail.ics, "SEQUENCE:")) >= 60, "a newer copy than the first invitation");
	assert.equal(field(mails.find((mail) => mail.to === "anna@example.org").ics, "METHOD:"), "CANCEL");
});

test("deleting an event tells the guests; a past event stays quiet", async (t) => {
	const calendar = await createCalendarFixture(t);
	const { body: { event } } = await calendar.create(input());
	calendar.take();
	calendar.refuse.add("bob@example.net");
	assert.deepEqual((await calendar.remove(event.id)).body, { ok: true, undelivered: ["bob@example.net"] });
	assert.equal(calendar.events().length, 0, "deleted although one mail failed");
	const [mail] = calendar.take();
	assert.equal(mail.subject, "Cancelled: Plan");
	assert.match(mail.ics, /METHOD:CANCEL\r\n[^]*STATUS:CANCELLED/);

	const { body: { event: past } } = await calendar.create(input({ startsAt: inDays(-3).toISOString(), endsAt: inDays(-3, 1).toISOString() }));
	calendar.take();
	await calendar.remove(past.id);
	assert.equal(calendar.take().length, 0);
});

test("changing a running series keeps its ID for the guests", async (t) => {
	const calendar = await createCalendarFixture(t);
	const series = input({ repeat: "daily", startsAt: inDays(-4, 1).toISOString(), endsAt: inDays(-4, 2).toISOString(), timeZone: "UTC" });
	const { body: { event } } = await calendar.create(series);
	assert.match(calendar.take()[0].ics, /RRULE:FREQ=DAILY/);

	const from = new Date();
	const next = { ...series, startsAt: inDays(0, 1).toISOString(), endsAt: inDays(0, 2).toISOString(), effectiveFrom: from.toISOString() };
	await calendar.update(event.id, { ...next, color: "#dc2626" });
	assert.equal(calendar.take().length, 0, "the same meeting, only saved from today on");
	await calendar.update(event.id, { ...next, title: "Plan B" });
	const mails = calendar.take();
	assert.equal(mails.length, 2);
	assert.equal(field(mails[0].ics, "UID:"), `${event.id}@mailos`);
	assert.match(mails[0].subject, /^Updated invitation: Plan B/);
	const rows = calendar.events();
	assert.equal(rows.find((row) => row.id === event.id).title, "Plan B");
	assert.ok(rows.some((row) => row.id !== event.id && row.title === "Plan" && row.repeat_until), "the past stays as it was");

	await calendar.remove(event.id, { effectiveFrom: new Date().toISOString() });
	assert.deepEqual(calendar.take().map((mail) => mail.subject), ["Cancelled: Plan B", "Cancelled: Plan B"]);
});

test("a new title does not repeat a reminder, a new time does", async (t) => {
	const calendar = await createCalendarFixture(t);
	const { body: { event } } = await calendar.create(input({ reminderMinutes: 10, attendees: [] }));
	const reminded = () => calendar.events()[0].last_reminded_start;
	calendar.raw.prepare("UPDATE calendar_events SET last_reminded_start = starts_at").run();
	const moved = calendar.events()[0].starts_at;
	const same = { ...input({ attendees: [] }), startsAt: event.startsAt, endsAt: event.endsAt, reminderMinutes: 10 };
	await calendar.update(event.id, { ...same, title: "New" });
	assert.equal(reminded(), moved);
	await calendar.update(event.id, { ...same, startsAt: inDays(6).toISOString(), endsAt: inDays(6, 1).toISOString() });
	assert.equal(reminded(), null);
});

test("an earlier time set by the assistant gets its own reminder", async (t) => {
	const calendar = await createCalendarFixture(t);
	const { body: { event } } = await calendar.create(input({ reminderMinutes: 10, attendees: [] }));
	const reminded = () => calendar.events()[0].last_reminded_start;
	calendar.raw.prepare("UPDATE calendar_events SET last_reminded_start = starts_at").run();
	await calendar.approveTool("update_events", { updates: [{ eventId: event.id, title: "New" }] });
	assert.notEqual(reminded(), null);
	await calendar.approveTool("update_events", { updates: [{ eventId: event.id, startsAt: inDays(4).toISOString() }] });
	assert.equal(reminded(), null);
});

test("without a usable mailbox the event is saved and every guest is named", async (t) => {
	const calendar = await createCalendarFixture(t);
	calendar.raw.prepare("UPDATE mailboxes SET disabled = 1").run();
	const { status, body } = await calendar.create(input());
	assert.equal(status, 200);
	assert.deepEqual(body.undelivered, ["anna@example.org", "bob@example.net"]);
});

test("an API key needs the send permission for the mailbox", async (t) => {
	const calendar = await createCalendarFixture(t);
	const key = { Authorization: "Bearer ep_test" };
	calendar.context.key = { user: calendar.context.user, scopes: ["calendar:write"], mailboxIds: null };
	assert.equal((await calendar.create(input(), key)).status, 403);
	assert.equal((await calendar.create(input({ mailboxId: undefined }), key)).status, 200);
	assert.equal(calendar.take().length, 0, "guests are only recorded");
	calendar.context.key.scopes.push("send");
	const { body: { event } } = await calendar.create(input(), key);
	assert.equal(calendar.take().length, 2);
	calendar.context.key.scopes = ["calendar:write"];
	assert.equal((await calendar.update(event.id, input({ title: "Other" }), key)).status, 403);
	assert.equal((await calendar.remove(event.id, {}, key)).status, 200);
	assert.equal(calendar.take().length, 0);
});

test("an event takes at most 50 guests", async (t) => {
	const calendar = await createCalendarFixture(t);
	const attendees = Array.from({ length: 51 }, (_, index) => `guest${index}@example.org`);
	assert.equal((await calendar.create(input({ attendees }))).status, 400);
	assert.equal(calendar.events().length, 0);
});

test("a series edited while one of its dates is going on stays one series", async (t) => {
	const calendar = await createCalendarFixture(t);
	const series = input({ repeat: "daily", startsAt: inDays(-3, -0.5).toISOString(), endsAt: inDays(-3, 0.5).toISOString(), timeZone: "UTC" });
	const { body: { event } } = await calendar.create(series);
	calendar.take();
	const next = { ...series, startsAt: inDays(1, -0.5).toISOString(), endsAt: inDays(1, 0.5).toISOString(), effectiveFrom: new Date().toISOString() };
	await calendar.update(event.id, { ...next, color: "#dc2626" });
	assert.equal(calendar.take().length, 0, "a color is no news for guests");
	await calendar.update(event.id, { ...next, title: "Plan B" });
	const mails = calendar.take();
	assert.equal(mails.length, 2, "one mail for each guest");
	assert.equal(field(mails[0].ics, "UID:"), `${event.id}@mailos`);
});

test("a change from a later date on splits the series for the guests", async (t) => {
	const calendar = await createCalendarFixture(t);
	const series = input({ repeat: "daily", timeZone: "UTC" });
	const { body: { event } } = await calendar.create(series);
	calendar.take();
	await calendar.update(event.id, { ...series, title: "Plan B", startsAt: inDays(8).toISOString(), endsAt: inDays(8, 1).toISOString(), effectiveFrom: inDays(8).toISOString() });
	const mails = calendar.take();
	assert.deepEqual(mails.map((mail) => mail.subject).sort(), ["Invitation: Plan B", "Invitation: Plan B", "Updated invitation: Plan", "Updated invitation: Plan"]);
	assert.equal(new Set(mails.map((mail) => field(mail.ics, "UID:"))).size, 2);
});

test("a monthly event without a stored day is the same after the editor writes the day down", async (t) => {
	const calendar = await createCalendarFixture(t);
	const series = input({ repeat: "monthly", timeZone: "UTC" });
	const { body: { event } } = await calendar.create(series);
	calendar.take();
	assert.equal(calendar.events()[0].repeat_anchor_day, null);
	await calendar.update(event.id, { ...series, color: "#dc2626", repeatAnchorDay: inDays(5).getUTCDate() });
	assert.equal(calendar.take().length, 0);
});

test("two deletions at once tell the guests once", async (t) => {
	const calendar = await createCalendarFixture(t);
	const { body: { event } } = await calendar.create(input());
	calendar.take();
	const results = await Promise.all([calendar.remove(event.id), calendar.remove(event.id)]);
	assert.deepEqual(results.map((result) => result.status).sort(), [200, 404]);
	assert.equal(calendar.take().length, 2);
});
