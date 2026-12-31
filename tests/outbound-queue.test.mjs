import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-outbound-"));
after(() => rmSync(directory, { recursive: true, force: true }));

await build({
	stdin: {
		contents: `
			export { processOutboundQueue, sendEmail, sendScheduledMessageNow } from "./src/lib/email/send.ts";
			export { getHeldSends, rescheduleScheduledSend } from "./src/lib/email/scheduled.ts";
			export { sweepOutboundJobs } from "./src/lib/email/outbound-sweep.ts";
			export { createCampaign, getCampaign, runCampaign, runCampaignSends, setCampaignState, unsubscribeByToken, updateCampaign, chunkRecipients } from "./src/lib/campaigns/service.ts";
			export { planAfter } from "./src/lib/campaigns/delivery.ts";
			export { getDb } from "./src/db/index.ts";
			export { getFcmDeviceKeyId, registerPushDevice, hasFreshFcmRegistration } from "./src/lib/push/native.ts";
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
		`,
		resolveDir: root,
		sourcefile: "outbound-test-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	alias: { "@": join(root, "src") },
	logLevel: "silent",
});
const app = await import(pathToFileURL(join(directory, "entry.mjs")).href);

const MINUTE = 60_000;
const seconds = (date) => Math.floor(date.getTime() / 1000);
const QUOTA = "You have reached your daily sending quota";

async function createFixture(t) {
	const database = new app.SqliteDatabase(join(directory, `${crypto.randomUUID()}.sqlite`));
	t.after(() => database.db.close());
	await app.applyMigrations(database, join(root, "drizzle/migrations"));
	const now = seconds(new Date());
	const raw = database.db;
	raw.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u1', 'kevin@example.com', 'Kevin', 'x', ?)").run(now);
	raw.prepare("INSERT INTO domains (id, user_id, hostname, zone_id, sending_provider, created_at) VALUES ('d1', 'u1', 'example.com', 'zone', 'cloudflare', ?)").run(now);
	raw.prepare("INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES ('mb1', 'u1', 'd1', 'kevin', ?)").run(now);
	const queue = [];
	const delivered = [];
	const env = {
		DB: database,
		APP_URL: "https://mail.example.com",
		OUTBOUND_QUEUE: { send: async (body, options) => { if (env.queueDown) throw new Error("queue down"); queue.push({ body, options }); } },
		EMAIL: { send: async (message) => { if (env.fail) throw new Error(env.fail); delivered.push(message); return { messageId: `<${delivered.length}@example.com>` }; } },
		BUCKET: { get: async () => null, put: async () => undefined, delete: async () => undefined },
	};
	const job = (messageId) => raw.prepare("SELECT * FROM outbound_jobs WHERE message_id = ?").get(messageId);
	const message = (messageId) => raw.prepare("SELECT * FROM messages WHERE id = ?").get(messageId);
	const age = (messageId, { scheduled, updated }) => raw.prepare("UPDATE outbound_jobs SET scheduled_at = coalesce(?, scheduled_at), updated_at = coalesce(?, updated_at) WHERE message_id = ?")
		.run(scheduled === undefined ? null : seconds(new Date(Date.now() - scheduled)), updated === undefined ? null : seconds(new Date(Date.now() - updated)), messageId);
	const schedule = (extra = {}) => app.sendEmail(env, { userId: "u1", mailboxId: "mb1", from: "kevin@example.com", to: "anna@example.org", subject: "Offer", text: "Hello", scheduledAt: new Date(Date.now() + 60 * MINUTE), ...extra });
	return { env, raw, queue, delivered, job, message, age, schedule };
}

const nextMidnight = () => { const date = new Date(); date.setUTCHours(24, 0, 0, 0); return date; };

test("a composer send that meets the daily limit waits in Scheduled with the reason", async (t) => {
	const { env, raw, queue, delivered, job, message } = await createFixture(t);
	raw.prepare("INSERT INTO user_compose_preferences (user_id, undo_send_seconds, updated_at) VALUES ('u1', 0, 0)").run();
	env.fail = QUOTA;
	const input = { userId: "u1", mailboxId: "mb1", from: "kevin@example.com", to: "anna@example.org", subject: "Offer", text: "Hello" };
	const result = await app.sendEmail(env, { ...input, undoSend: true });
	assert.equal(result.held, true);
	assert.ok(new Date(result.scheduledAt) >= nextMidnight());
	assert.equal(message(result.messageId).status, "queued");
	assert.equal(job(result.messageId).status, "queued");
	assert.equal(queue.length, 1);
	const db = app.getDb(env);
	assert.equal((await app.getHeldSends(db, [result.messageId])).size, 1);

	// Send now: still full, so it waits again; once there is room it goes out, once.
	assert.ok((await app.sendScheduledMessageNow(env, result.messageId)).heldUntil);
	env.fail = null;
	assert.deepEqual(await app.sendScheduledMessageNow(env, result.messageId), { heldUntil: null });
	assert.equal(await app.sendScheduledMessageNow(env, result.messageId), null);
	assert.equal(delivered.length, 1);
	assert.equal(message(result.messageId).status, "sent");

	// An API call gets the error at once instead of a delay it did not ask for.
	env.fail = QUOTA;
	await assert.rejects(app.sendEmail(env, input), /daily sending quota/);
});

test("a new time chosen by the user clears the held reason", async (t) => {
	const { env, queue, schedule, age } = await createFixture(t);
	const { messageId } = await schedule();
	age(messageId, { scheduled: MINUTE });
	env.fail = QUOTA;
	await app.processOutboundQueue(env, queue[0].body);
	const db = app.getDb(env);
	assert.equal((await app.getHeldSends(db, [messageId])).size, 1);
	assert.ok(await app.rescheduleScheduledSend(db, messageId, new Date(Date.now() + 60 * MINUTE)));
	assert.equal((await app.getHeldSends(db, [messageId])).size, 0);
});

test("the sweep re-queues a lost job once, and two copies of it send one email", async (t) => {
	const { env, queue, delivered, message, schedule, age } = await createFixture(t);
	const { messageId } = await schedule();
	queue.length = 0;
	await app.sweepOutboundJobs(env);
	assert.equal(queue.length, 0, "a job that is not due stays alone");
	age(messageId, { scheduled: 10 * MINUTE, updated: 60 * MINUTE });
	await app.sweepOutboundJobs(env);
	await app.sweepOutboundJobs(env);
	assert.equal(queue.length, 1, "it is not queued again on every run");
	await Promise.all([app.processOutboundQueue(env, queue[0].body), app.processOutboundQueue(env, queue[0].body)]);
	assert.equal(delivered.length, 1);
	assert.equal(message(messageId).status, "sent");
});

test("a send whose queue message could not be stored is picked up by the sweep", async (t) => {
	const { env, queue, schedule, age } = await createFixture(t);
	env.queueDown = true;
	const { messageId } = await schedule();
	env.queueDown = false;
	age(messageId, { scheduled: 10 * MINUTE, updated: 60 * MINUTE });
	await app.sweepOutboundJobs(env);
	assert.equal(queue.length, 1);
});

test("a stuck job is sent again only when it had not reached a sending service", async (t) => {
	const { env, raw, queue, delivered, job, message, schedule, age } = await createFixture(t);
	const before = await schedule();
	const during = await schedule();
	const unknown = await schedule();
	raw.prepare("UPDATE outbound_jobs SET status = 'sending'").run();
	raw.prepare("UPDATE outbound_jobs SET error = 'claimed' WHERE message_id = ?").run(before.messageId);
	raw.prepare("UPDATE outbound_jobs SET error = 'handed-off' WHERE message_id = ?").run(during.messageId);
	for (const { messageId } of [before, during]) age(messageId, { scheduled: 30 * MINUTE, updated: 30 * MINUTE });
	age(unknown.messageId, { scheduled: 48 * 60 * MINUTE, updated: 48 * 60 * MINUTE });
	queue.length = 0;
	await app.sweepOutboundJobs(env);
	assert.deepEqual(queue.map((item) => item.body.messageId), [before.messageId]);
	for (const { messageId } of [during, unknown]) {
		assert.equal(message(messageId).status, "failed");
		assert.match(job(messageId).error, /cannot tell whether/);
	}
	await app.processOutboundQueue(env, queue[0].body);
	assert.equal(delivered.length, 1);
});

test("a job that an older version was sending when it was stopped is not sent again", async (t) => {
	const { env, raw, queue, message, job, schedule, age } = await createFixture(t);
	const { messageId } = await schedule();
	// Older versions left no mark at all, whether or not the email had gone out.
	raw.prepare("UPDATE outbound_jobs SET status = 'sending', error = NULL").run();
	age(messageId, { scheduled: 30 * MINUTE, updated: 30 * MINUTE });
	queue.length = 0;
	await app.sweepOutboundJobs(env);
	assert.equal(queue.length, 0);
	assert.equal(message(messageId).status, "failed");
	assert.match(job(messageId).error, /cannot tell whether/);
});

test("a job put back by the sweep is not shown as held by the daily limit", async (t) => {
	const { env, raw, delivered, queue, schedule, age } = await createFixture(t);
	const { messageId } = await schedule();
	raw.prepare("UPDATE outbound_jobs SET status = 'sending', error = 'claimed'").run();
	age(messageId, { scheduled: 30 * MINUTE, updated: 30 * MINUTE });
	await app.sweepOutboundJobs(env);
	assert.equal((await app.getHeldSends(app.getDb(env), [messageId])).size, 0);
	await app.processOutboundQueue(env, queue.at(-1).body);
	assert.equal(delivered.length, 1);
});

test("an email that is days late goes back to Drafts instead of out", async (t) => {
	const { env, queue, message, job, schedule, age } = await createFixture(t);
	const { messageId } = await schedule();
	queue.length = 0;
	age(messageId, { scheduled: 4 * 24 * 60 * MINUTE, updated: 4 * 24 * 60 * MINUTE });
	await app.sweepOutboundJobs(env);
	assert.equal(queue.length, 0);
	assert.equal(message(messageId).status, "draft");
	assert.equal(job(messageId), undefined);
});

test("attachments that cannot be read leave the job waiting for the retry", async (t) => {
	const { env, raw, queue, delivered, job, schedule, age } = await createFixture(t);
	const { messageId } = await schedule({ attachments: [{ filename: "a.txt", type: "text/plain", content: new TextEncoder().encode("a").buffer }] });
	age(messageId, { scheduled: MINUTE });
	env.BUCKET.get = async () => { throw new Error("storage down"); };
	assert.ok(raw.prepare("SELECT 1 FROM message_attachments WHERE message_id = ?").get(messageId));
	await assert.rejects(app.processOutboundQueue(env, queue[0].body));
	assert.equal(job(messageId).status, "queued");
	assert.equal(delivered.length, 0);
});

test("a scheduled message moved to Trash is not sent", async (t) => {
	const { env, raw, queue, delivered, job, schedule, age } = await createFixture(t);
	const { messageId } = await schedule();
	age(messageId, { scheduled: MINUTE });
	raw.prepare("UPDATE messages SET status = 'trash' WHERE id = ?").run(messageId);
	await app.processOutboundQueue(env, queue[0].body);
	assert.equal(delivered.length, 0);
	assert.equal(job(messageId), undefined);
});

// ---- Campaigns ----

/** Open all day, every day, so the first email is due at once whenever the test runs. */
const alwaysOpen = { timeZone: "UTC", dailyLimit: 500, minGapSeconds: 20, maxGapSeconds: 20, days: [0, 1, 2, 3, 4, 5, 6], windowStart: "00:00", windowEnd: "00:00", startAt: null };
const campaignInput = (rows, settings = {}) => ({
	name: "News", mailboxId: "mb1", fromAddress: "kevin@example.com", subjectTemplate: "Hi {{Name}}", bodyTemplate: "Hello {{Name}}",
	settings: { schedule: alwaysOpen, columns: { email: "Email", name: "Name", subject: null, body: null }, trackOpens: false, unsubscribeLink: true, stopAfterFailures: 5, ...settings },
	rows,
});
const people = (count) => Array.from({ length: count }, (_, i) => ({ Email: `person${i}@example.org`, Name: `Person "${i}" 'é'` }));

test("a large list is saved whole, with its rows intact", async (t) => {
	const { env, raw } = await createFixture(t);
	const campaign = await app.createCampaign(env, "u1", campaignInput([...people(2500), { Email: "broken", Name: "" }]), "https://mail.example.com");
	assert.equal(campaign.total, 2501);
	assert.equal(campaign.pending, 2500);
	assert.equal(campaign.skipped, 1);
	const row = raw.prepare("SELECT * FROM campaign_recipients WHERE position = 1235").get();
	assert.equal(row.email, "person1234@example.org");
	assert.equal(row.name, `Person "1234" 'é'`);
	assert.deepEqual(JSON.parse(row.fields), people(1235)[1234]);
	assert.equal(typeof row.position, "number");
	assert.equal(row.message_id, null);
	assert.ok(row.unsubscribe_token);
});

test("a list that cannot be saved leaves no campaign behind", async (t) => {
	const { env, raw } = await createFixture(t);
	raw.exec("CREATE TRIGGER stop_it BEFORE INSERT ON campaign_recipients WHEN new.position = 1500 BEGIN SELECT raise(abort, 'disk full'); END");
	await assert.rejects(app.createCampaign(env, "u1", campaignInput(people(2000)), null), (error) => error.code === "saveFailed");
	assert.equal(raw.prepare("SELECT count(*) AS n FROM campaigns").get().n, 0);
	assert.equal(raw.prepare("SELECT count(*) AS n FROM campaign_recipients").get().n, 0);
});

test("recipient parts respect the row and size limits", () => {
	const rows = Array.from({ length: 5 }, () => ({ fields: "x".repeat(10) }));
	assert.deepEqual(app.chunkRecipients(rows, 2, 100).map((part) => part.length), [2, 2, 1]);
	assert.deepEqual(app.chunkRecipients(rows, 100, 25).map((part) => part.length), [2, 2, 1]);
	assert.deepEqual(app.chunkRecipients([{ fields: "x".repeat(99) }], 100, 25).map((part) => part.length), [1]);
});

test("campaign mail held by the daily limit goes out inside the campaign's own hours", async (t) => {
	const schedule = { ...alwaysOpen, timeZone: "Europe/London", windowStart: "09:00", windowEnd: "17:00", days: [1, 2, 3, 4, 5], dailyLimit: 2 };
	// Midnight UTC on Friday to Saturday: the next sending hours are on Monday.
	const saturday = new Date("2026-12-19T00:05:00Z");
	const first = app.planAfter(schedule, saturday, []);
	assert.equal(first.toISOString(), "2026-12-21T09:00:00.000Z");
	const second = app.planAfter(schedule, saturday, [first]);
	assert.equal(second.toISOString(), "2026-12-21T09:00:20.000Z");
	assert.equal(app.planAfter(schedule, saturday, [first, second]).toISOString(), "2026-12-22T09:00:00.000Z");

	const { env, raw, queue, job, age } = await createFixture(t);
	const campaign = await app.createCampaign(env, "u1", campaignInput(people(1)), "https://mail.example.com");
	await app.setCampaignState(env, "u1", campaign.id, "start");
	const { message_id: messageId } = raw.prepare("SELECT message_id FROM campaign_recipients").get();
	assert.equal(queue.length, 1, "campaign mail always goes through the queue");
	const open = new Date(nextMidnight().getTime() + 5 * 60 * MINUTE);
	const hour = String(open.getUTCHours()).padStart(2, "0");
	raw.prepare("UPDATE campaigns SET settings = json_set(settings, '$.schedule.windowStart', ?, '$.schedule.windowEnd', ?)").run(`${hour}:00`, `${hour}:30`);
	age(messageId, { scheduled: MINUTE });
	env.fail = QUOTA;
	await app.processOutboundQueue(env, queue[0].body);
	const waiting = job(messageId);
	assert.equal(waiting.status, "queued");
	assert.equal(waiting.scheduled_at, seconds(open));
	assert.equal(raw.prepare("SELECT scheduled_for FROM campaign_recipients").get().scheduled_for, seconds(open));
});

test("unsubscribing withdraws campaign mail that is already queued", async (t) => {
	const { env, raw, queue, delivered } = await createFixture(t);
	const campaign = await app.createCampaign(env, "u1", campaignInput(people(2)), "https://mail.example.com");
	await app.setCampaignState(env, "u1", campaign.id, "start");
	const [first] = raw.prepare("SELECT * FROM campaign_recipients ORDER BY position").all();
	assert.equal(first.status, "queued");
	await app.unsubscribeByToken(env, first.unsubscribe_token);
	const after = raw.prepare("SELECT * FROM campaign_recipients WHERE id = ?").get(first.id);
	assert.equal(after.status, "unsubscribed");
	assert.equal(raw.prepare("SELECT count(*) AS n FROM outbound_jobs WHERE message_id = ?").get(first.message_id).n, 0);
	assert.equal(raw.prepare("SELECT count(*) AS n FROM messages WHERE id = ?").get(first.message_id).n, 0, "it does not appear in Drafts");
	await app.processOutboundQueue(env, queue[0].body);
	assert.equal(delivered.length, 0);
});

test("the unsubscribe list and a pause are checked again just before delivery", async (t) => {
	const { env, raw, queue, delivered, age } = await createFixture(t);
	const campaign = await app.createCampaign(env, "u1", campaignInput(people(1)), "https://mail.example.com");
	await app.setCampaignState(env, "u1", campaign.id, "start");
	const recipient = () => raw.prepare("SELECT * FROM campaign_recipients").get();
	const messageId = recipient().message_id;
	age(messageId, { scheduled: MINUTE });
	raw.prepare("INSERT INTO campaign_suppressions (id, user_id, email, created_at) VALUES ('s1', 'u1', 'person0@example.org', ?)").run(seconds(new Date()));
	await app.processOutboundQueue(env, queue[0].body);
	assert.equal(delivered.length, 0);
	assert.equal(recipient().status, "unsubscribed");

	raw.prepare("DELETE FROM campaign_suppressions").run();
	raw.prepare("UPDATE campaign_recipients SET status = 'pending', error = NULL").run();
	raw.prepare("UPDATE campaigns SET status = 'running', next_send_at = NULL").run();
	await app.runCampaign(env, campaign.id, new Date());
	raw.prepare("UPDATE campaigns SET status = 'paused'").run();
	age(recipient().message_id, { scheduled: MINUTE });
	await app.processOutboundQueue(env, queue.at(-1).body);
	assert.equal(delivered.length, 0);
	assert.equal(recipient().status, "pending");
});

/** A started campaign whose queued job was written by a version that did not name the recipient in it, as after an update of a Node server. */
async function startOldCampaign(fixture) {
	const { env, raw, queue } = fixture;
	const campaign = await app.createCampaign(env, "u1", campaignInput(people(1)), "https://mail.example.com");
	await app.setCampaignState(env, "u1", campaign.id, "start");
	raw.prepare("UPDATE outbound_jobs SET payload = json_remove(payload, '$.campaignRecipientId')").run();
	queue.length = 0;
	const recipient = () => raw.prepare("SELECT * FROM campaign_recipients").get();
	const late = (ms) => {
		fixture.age(recipient().message_id, { scheduled: ms, updated: ms });
		raw.prepare("UPDATE campaign_recipients SET scheduled_for = ?").run(seconds(new Date(Date.now() - ms)));
	};
	return { campaign, recipient, late };
}

test("a lost campaign email of an older version still respects the unsubscribe list", async (t) => {
	const fixture = await createFixture(t);
	const { env, raw, queue, delivered, age } = fixture;
	const { recipient, late } = await startOldCampaign(fixture);
	late(60 * MINUTE);
	await app.sweepOutboundJobs(env);
	assert.equal(queue.length, 1);
	raw.prepare("INSERT INTO campaign_suppressions (id, user_id, email, created_at) VALUES ('s1', 'u1', 'person0@example.org', ?)").run(seconds(new Date()));
	age(recipient().message_id, { scheduled: MINUTE });
	await app.processOutboundQueue(env, queue[0].body);
	assert.equal(delivered.length, 0);
	assert.equal(recipient().status, "unsubscribed");
});

test("a campaign email that is days late waits for its campaign again, not in Drafts", async (t) => {
	const fixture = await createFixture(t);
	const { env, raw } = fixture;
	const { campaign, recipient, late } = await startOldCampaign(fixture);
	late(5 * 24 * 60 * MINUTE);
	await app.sweepOutboundJobs(env);
	assert.equal(raw.prepare("SELECT count(*) AS n FROM messages").get().n, 0);
	assert.equal(recipient().status, "pending");
	await app.runCampaign(env, campaign.id, new Date());
	assert.equal(recipient().status, "queued");
});

test("the sweep and the campaign run at the same moment never drop a recipient", async (t) => {
	const fixture = await createFixture(t);
	const { env, raw } = fixture;
	const { campaign, recipient, late } = await startOldCampaign(fixture);
	late(5 * 24 * 60 * MINUTE);
	for (let round = 0; round < 3; round += 1) await Promise.all([app.runCampaignSends(env, new Date()), app.sweepOutboundJobs(env)]);
	assert.equal(recipient().status, "queued");
	assert.equal(raw.prepare("SELECT status FROM campaigns WHERE id = ?").get(campaign.id).status, "running");
});

test("a campaign still ends when the result of a delivered email could not be saved", async (t) => {
	const { env, raw, queue, delivered, message, age } = await createFixture(t);
	const campaign = await app.createCampaign(env, "u1", campaignInput(people(1)), "https://mail.example.com");
	await app.setCampaignState(env, "u1", campaign.id, "start");
	const { message_id: messageId } = raw.prepare("SELECT message_id FROM campaign_recipients").get();
	age(messageId, { scheduled: MINUTE });
	raw.exec("CREATE TRIGGER stop_it BEFORE UPDATE ON outbound_jobs WHEN new.status = 'sent' BEGIN SELECT raise(abort, 'database down'); END");
	await app.processOutboundQueue(env, queue[0].body);
	assert.equal(delivered.length, 1);
	assert.equal(message(messageId).status, "queued", "both results are saved or neither");
	age(messageId, { updated: 30 * MINUTE });
	raw.prepare("UPDATE campaign_recipients SET scheduled_for = ?").run(seconds(new Date(Date.now() - 30 * MINUTE)));
	await app.sweepOutboundJobs(env);
	await app.runCampaign(env, campaign.id, new Date());
	const recipient = raw.prepare("SELECT * FROM campaign_recipients").get();
	assert.equal(recipient.status, "failed");
	assert.match(recipient.error, /cannot tell whether/);
	assert.equal(raw.prepare("SELECT status FROM campaigns").get().status, "completed");
	assert.equal(delivered.length, 1);
});

test("a draft campaign can be changed, but not emptied", async (t) => {
	const { env } = await createFixture(t);
	const campaign = await app.createCampaign(env, "u1", campaignInput(people(1)), null);
	const changed = await app.updateCampaign(env, "u1", campaign.id, { subjectTemplate: "New subject", settings: { schedule: { ...alwaysOpen, dailyLimit: 20 } } });
	assert.equal(changed.subjectTemplate, "New subject");
	assert.equal(changed.settings.schedule.dailyLimit, 20);
	assert.equal(changed.settings.columns.email, "Email");
	await assert.rejects(app.updateCampaign(env, "u1", campaign.id, { bodyTemplate: "  " }), (error) => error.code === "bodyRequired");
	await app.setCampaignState(env, "u1", campaign.id, "start");
	await assert.rejects(app.updateCampaign(env, "u1", campaign.id, { subjectTemplate: "Later" }), (error) => error.code === "locked");
});

test("an answer follows the email it answers when that email has moved to another conversation", async (t) => {
	const { env, raw, message } = await createFixture(t);
	raw.prepare("INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, subject, status, provider_message_id, thread_id, created_at) VALUES ('in1', 'u1', 'mb1', 'inbound', 'anna@example.org', 'kevin@example.com', 'Re: Offer', 'received', '<in1@example.org>', 'moved-to', 1)").run();
	const input = { userId: "u1", mailboxId: "mb1", from: "kevin@example.com", to: "anna@example.org", subject: "Re: Offer", text: "Thanks" };

	// The open page still holds the conversation the email was in when it loaded.
	const stale = await app.sendEmail(env, { ...input, inReplyTo: "in1@example.org", references: ["first@x", "in1@example.org"], threadId: "in1@example.org" });
	assert.equal(message(stale.messageId).status, "sent");
	assert.equal(message(stale.messageId).thread_id, "moved-to");
	assert.equal(message(stale.messageId).in_reply_to, "in1@example.org");
	// Without a stored parent the given conversation stands, and a new email still starts its own.
	const unknown = await app.sendEmail(env, { ...input, inReplyTo: "elsewhere@x", threadId: "given" });
	assert.equal(message(unknown.messageId).thread_id, "given");
	const fresh = await app.sendEmail(env, input);
	assert.equal(message(fresh.messageId).thread_id, message(fresh.messageId).provider_message_id.replace(/[<>]/g, ""));

	// A scheduled answer is moved along while it waits, and delivery leaves it there.
	const waiting = await app.sendEmail(env, { ...input, inReplyTo: "in1@example.org", threadId: "in1@example.org", scheduledAt: new Date(Date.now() + 60 * MINUTE).toISOString() });
	raw.prepare("UPDATE messages SET thread_id = 'moved-again' WHERE thread_id = 'moved-to'").run();
	await app.sendScheduledMessageNow(env, waiting.messageId);
	assert.equal(message(waiting.messageId).status, "sent");
	assert.equal(message(waiting.messageId).thread_id, "moved-again");
});


test("FCM freshness matches only the exact authorized registration and expires", async (t) => {
	const { env, raw } = await createFixture(t);
	const now = seconds(new Date());
	raw.prepare("INSERT INTO sessions (id,user_id,token_hash,expires_at,created_at) VALUES ('s1','u1','hash',?,?)").run(now + 3600,now);
	const input = { userId: "u1", sessionId: "s1", token: "synthetic-device-token-123456789", previews: true, origin: "https://mail.example.com" };
	assert.equal(await app.hasFreshFcmRegistration(env,input),false);
	const key = await app.getFcmDeviceKeyId(env, "u1", "s1");
	await app.registerPushDevice(env,"u1",key,{ platform:"fcm", sessionId:"s1", token:input.token, environment:"production",topic:"com.fourteen.mailos", publicKey:null,previews:true,clientRef:input.origin });
	assert.equal(await app.hasFreshFcmRegistration(env,input),true);
	for (const change of [{ token:"different" }, { previews:false }, { sessionId:"s2" }, { userId:"u2" }, { origin:"https://other.example.com" }]) {
		assert.equal(await app.hasFreshFcmRegistration(env,{...input,...change}),false);
	}
	raw.prepare("UPDATE push_devices SET updated_at = ?").run(now - 13 * 3600);
	assert.equal(await app.hasFreshFcmRegistration(env,input),false);
});
