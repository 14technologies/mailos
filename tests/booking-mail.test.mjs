import assert from "node:assert/strict";
import test from "node:test";
import { createCalendarFixture } from "./helpers/calendar-mail.mjs";

async function createBookingFixture(t) {
	const calendar = await createCalendarFixture(t);
	const now = Math.floor(Date.now() / 1000);
	calendar.raw.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u2', 'mia@example.org', 'Mia', 'x', 1)").run();
	calendar.raw.prepare("INSERT INTO booking_events (id, user_id, name, slug, host_ids, duration_minutes, location, weekdays, created_at, updated_at) VALUES ('b1', 'u1', 'Intro call', 'intro', '[\"u1\",\"u2\"]', 30, 'https://meet.example.com/x', '[0,1,2,3,4,5,6]', ?, ?)").run(now, now);
	const slots = await calendar.slots("b1");
	const free = [slots[0]];
	for (const slot of slots) if (slot.startsAt >= free.at(-1).endsAt) free.push(slot);
	let next = 0;
	const book = (extra = {}) => calendar.book("b1", { startsAt: free[next++].startsAt, name: "Zed", email: "zed@example.net", ...extra });
	return { ...calendar, slots, bookNext: book };
}

test("a booking is confirmed to the booker and guests, and every host is told", async (t) => {
	const calendar = await createBookingFixture(t);
	const spam = "Buy now http://spam.example";
	for (const name of [spam, "Win at www.spam.example", "spam.example/win"]) assert.equal((await calendar.book("b1", { startsAt: calendar.slots[0].startsAt, name, email: "zed@example.net" })).status, 400);
	const name = "Dr. A. Spammy";
	const { status, body } = await calendar.bookNext({ name, notes: spam, guestEmails: "friend@example.org", timeZone: "Asia/Tokyo" });
	assert.equal(status, 200);
	assert.equal(body.confirmationSent, true);
	const mails = calendar.take();
	const by = (to) => mails.find((mail) => mail.to === to);
	assert.deepEqual(mails.map((mail) => mail.to).sort(), ["friend@example.org", "kevin@example.com", "mia@example.org", "zed@example.net"]);
	for (const to of ["zed@example.net", "friend@example.org"]) {
		const mail = by(to);
		assert.equal(mail.subject, "Confirmed: Intro call with Kevin, Mia");
		assert.match(JSON.stringify(mail.from), /kevin@example\.com/);
		assert.match(mail.text, /\(Asia\/Tokyo\)/);
		assert.match(mail.ics, new RegExp(`ATTENDEE;[^\\r]*mailto:${to}`));
		assert.equal(`${mail.subject}${mail.text}${mail.ics}`.toLowerCase().includes("spam"), false, "the booker's words never reach outsiders");
	}
	assert.match(by("kevin@example.com").text, /Notes:\nBuy now/);
	assert.equal(by("mia@example.org").ics, null);

	const [row, other] = ["u1", "u2"].map((id) => calendar.events().find((event) => event.user_id === id));
	assert.ok(by("zed@example.net").ics.includes(`UID:${row.id}@mailos`));
	assert.equal(row.mailbox_id, "mb1");
	assert.equal(other.mailbox_id, null, "only one host's event writes to the guests");
	assert.equal(calendar.raw.prepare("SELECT count(*) n FROM contacts").get().n, 0, "strangers do not become contacts");

	await calendar.remove(row.id);
	assert.deepEqual(calendar.take().map((mail) => mail.subject), ["Cancelled: Intro call with Dr. A. Spammy", "Cancelled: Intro call with Dr. A. Spammy"]);
});

test("a booking stands when no email can be sent", async (t) => {
	const calendar = await createBookingFixture(t);
	calendar.refuse.add("*");
	const refused = await calendar.bookNext();
	assert.equal(refused.status, 200);
	assert.equal(refused.body.confirmationSent, false);
	calendar.raw.prepare("UPDATE mailboxes SET disabled = 1").run();
	const without = await calendar.bookNext();
	assert.equal(without.status, 200);
	assert.equal(without.body.confirmationSent, false);
	assert.equal(calendar.events().length, 4);
});

test("a taken time is refused without any mail", async (t) => {
	const calendar = await createBookingFixture(t);
	const body = { startsAt: calendar.slots[0].startsAt, name: "Zed", email: "zed@example.net" };
	assert.equal((await calendar.book("b1", body)).status, 200);
	calendar.take();
	assert.equal((await calendar.book("b1", body)).status, 409);
	assert.equal(calendar.take().length, 0);
});

test("a stranger cannot use the page to mail one address over and over", async (t) => {
	const calendar = await createBookingFixture(t);
	for (let index = 0; index < 5; index += 1) assert.equal((await calendar.bookNext({ email: `a${index}@example.net`, guestEmails: "victim@example.org" })).status, 200);
	calendar.take();
	assert.equal((await calendar.bookNext({ email: "a6@example.net", guestEmails: "victim@example.org" })).status, 200);
	assert.equal(calendar.take().some((mail) => mail.to === "victim@example.org"), false);
	assert.equal((await calendar.bookNext({ email: "victim@example.org" })).status, 429);
});

test("guests, addresses and attempts are limited", async (t) => {
	const calendar = await createBookingFixture(t);
	const guests = (count) => Array.from({ length: count }, (_, index) => `g${index}@example.org`).join(",");
	assert.equal((await calendar.bookNext({ guestEmails: guests(11) })).status, 400);
	assert.equal((await calendar.bookNext({ guestEmails: "x@example.org\r\nBcc:y@example.org" })).status, 400);
	assert.equal((await calendar.bookNext({ email: "\"a\"<b@example.org>" })).status, 400);
	const keys = [];
	calendar.env.DEVICE_LOGIN_RATE_LIMIT = { limit: async ({ key }) => { keys.push(key); return { success: false }; } };
	assert.equal((await calendar.bookNext()).status, 429);
	assert.match(keys[0], /^booking:/);
	assert.equal(calendar.events().length, 0);
	assert.equal(calendar.take().length, 0);
});

test("cancelling a booking only writes to people who were told about it", async (t) => {
	const calendar = await createBookingFixture(t);
	for (let index = 0; index < 6; index += 1) await calendar.bookNext({ email: `a${index}@example.net`, guestEmails: "victim@example.org" });
	assert.equal(calendar.take().filter((mail) => mail.to === "victim@example.org").length, 5);
	const events = () => calendar.events().filter((event) => event.user_id === "u1");
	for (const event of events()) await calendar.remove(event.id);
	assert.equal(calendar.take().filter((mail) => mail.to === "victim@example.org").length, 5);

	const now = Math.floor(Date.now() / 1000);
	const add = calendar.raw.prepare("INSERT INTO calendar_events (id, user_id, title, description, starts_at, ends_at, created_at, updated_at) VALUES (?, 'u1', 'x', 'Booked by x', 1, 2, ?, ?)");
	for (let index = 0; index < 100; index += 1) add.run(`evt_old${index}`, now, now);
	assert.equal((await calendar.bookNext({ email: "late@example.net" })).body.confirmationSent, false);
	calendar.take();
	await calendar.remove(events().find((event) => event.attendees.includes("late@example.net")).id);
	assert.equal(calendar.take().length, 0);
});
