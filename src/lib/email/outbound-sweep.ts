import { and, asc, eq, isNotNull, isNull, lt, or } from "drizzle-orm";
import { getDb } from "@/db";
import { campaignRecipients, mailboxes, messages, outboundJobs } from "@/db/schema";
import { holdCampaignRecipient, takeBackQueued } from "@/lib/campaigns/delivery";
import { CLAIMED, enqueueOutboundJob, type SendEmailInput } from "@/lib/email/send";
import { cancelScheduledSend } from "@/lib/email/scheduled";
import { dispatchWebhooks } from "@/lib/email/webhooks";

const MINUTE = 60_000;
/** A waiting job this late has probably lost its queue message; the queue itself is minutes late at most. */
const OVERDUE_MS = 5 * MINUTE;
/** A job is put back in the queue at most this often, so a slow queue does not fill up with copies. */
const REQUEUE_EVERY_MS = 9 * MINUTE;
/** No sending worker runs this long (a queue consumer stops after 15 minutes). */
const STUCK_MS = 20 * MINUTE;
/** Later than this the email may no longer make sense, so its writer decides: it goes back to Drafts. */
const TOO_LATE_MS = 3 * 24 * 60 * MINUTE;
const MAX_JOBS = 100;

/**
 * Finds outbound jobs the queue has lost and gets them moving again. Sending twice is prevented by the job
 * itself: only one worker can claim it, and only one can mark it as handed to a sending service (see
 * send.ts). A job that stopped after that mark, or that an older version was sending, may already be sent, so it is
 * reported as failed instead.
 */
export async function sweepOutboundJobs(env: CloudflareEnv, now = new Date()): Promise<void> {
	const db = getDb(env);
	const before = (ms: number) => new Date(now.getTime() - ms);
	// Reached through the waiting messages of each mailbox, which are indexed; the job table is not. A cross
	// join keeps SQLite to that order, where it would otherwise read the index of every stored message.
	const jobs = await db
		.select({ id: outboundJobs.id, userId: outboundJobs.userId, messageId: messages.id, status: outboundJobs.status, error: outboundJobs.error, payload: outboundJobs.payload, scheduledAt: outboundJobs.scheduledAt, updatedAt: outboundJobs.updatedAt })
		.from(mailboxes)
		.crossJoin(messages)
		.innerJoin(outboundJobs, eq(outboundJobs.messageId, messages.id))
		.where(and(eq(messages.mailboxId, mailboxes.id), eq(messages.status, "queued"), or(
			and(eq(outboundJobs.status, "queued"), isNotNull(outboundJobs.scheduledAt), lt(outboundJobs.scheduledAt, before(OVERDUE_MS)), lt(outboundJobs.updatedAt, before(REQUEUE_EVERY_MS))),
			and(eq(outboundJobs.status, "sending"), lt(outboundJobs.updatedAt, before(STUCK_MS))),
		)))
		.orderBy(asc(outboundJobs.updatedAt))
		.limit(MAX_JOBS);

	for (const job of jobs) {
		try {
			if (job.status === "sending") {
				const mayBeSent = job.error !== CLAIMED;
				// An immediate send reported its error to the writer when it stopped, so it is not sent later by surprise.
				if (mayBeSent || !job.scheduledAt) {
					await failInterrupted(env, db, job, mayBeSent);
					continue;
				}
			}
			// Stopped before the message was handed over: it was not sent, so it can wait for a worker again.
			if (job.status === "sending") {
				const released = await db
					.update(outboundJobs)
					.set({ status: "queued", error: null, updatedAt: now })
					.where(and(eq(outboundJobs.id, job.id), eq(outboundJobs.status, "sending"), eq(outboundJobs.error, CLAIMED)))
					.returning({ id: outboundJobs.id });
				if (!released.length) continue;
			}
			const namedRecipientId = campaignRecipientOf(job.payload);
			const recipientId = namedRecipientId ?? await findCampaignRecipient(db, job.messageId);
			if (job.scheduledAt && job.scheduledAt < before(TOO_LATE_MS)) {
				if (recipientId) await takeBackQueued(db, { id: recipientId, messageId: job.messageId }, { status: "pending" });
				else await cancelScheduledSend(db, job.messageId);
				continue;
			}
			// A late campaign email still keeps to the campaign's sending hours and gaps.
			const slot = recipientId ? await holdCampaignRecipient(env, recipientId, now) : null;
			const waiting = await db
				.update(outboundJobs)
				.set({
					updatedAt: now,
					...(slot ? { scheduledAt: slot } : {}),
					// Delivery checks the unsubscribe list and the campaign's state through this id.
					...(recipientId && !namedRecipientId ? { payload: JSON.stringify({ ...JSON.parse(job.payload), campaignRecipientId: recipientId }) } : {}),
				})
				.where(and(eq(outboundJobs.id, job.id), eq(outboundJobs.status, "queued")))
				.returning({ id: outboundJobs.id });
			if (waiting.length) await enqueueOutboundJob(env, job.id, job.messageId, slot ?? now);
		} catch (error) {
			console.error("Outbound job could not be recovered", { jobId: job.id, error });
		}
	}
}

async function failInterrupted(env: CloudflareEnv, db: ReturnType<typeof getDb>, job: { id: string; userId: string; messageId: string; error: string | null }, mayBeSent: boolean): Promise<void> {
	const error = mayBeSent
		? "Sending was interrupted, so MailOS cannot tell whether this email arrived. Check with the recipient before sending it again."
		: "Sending was interrupted before this email left. Send it again.";
	const failed = await db
		.update(outboundJobs)
		.set({ status: "failed", error, updatedAt: new Date() })
		.where(and(eq(outboundJobs.id, job.id), eq(outboundJobs.status, "sending"), job.error === null ? isNull(outboundJobs.error) : eq(outboundJobs.error, job.error)))
		.returning({ id: outboundJobs.id });
	if (!failed.length) return;
	await db.update(messages).set({ status: "failed" }).where(and(eq(messages.id, job.messageId), eq(messages.status, "queued")));
	await dispatchWebhooks(env, job.userId, "message.failed", { messageId: job.messageId, error });
}

/** Campaign mail queued by an older version does not name its recipient, but the recipient names the message. */
async function findCampaignRecipient(db: ReturnType<typeof getDb>, messageId: string): Promise<string | undefined> {
	// Before the campaigns migration is applied the table does not exist yet; other mail must still be recovered.
	const [recipient] = await db.select({ id: campaignRecipients.id }).from(campaignRecipients).where(eq(campaignRecipients.messageId, messageId)).limit(1).catch(() => []);
	return recipient?.id;
}

function campaignRecipientOf(payload: string): string | undefined {
	try {
		return (JSON.parse(payload) as SendEmailInput).campaignRecipientId;
	} catch {
		return undefined;
	}
}
