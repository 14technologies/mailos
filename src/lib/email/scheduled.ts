import { and, eq, exists, inArray, isNotNull } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { messages, outboundJobs } from "@/db/schema";

/** Matches outbound messages whose send job is still waiting for its scheduled time. */
export function scheduledMessageCondition(db: ReturnType<typeof getDb>): SQL {
	return and(
		eq(messages.direction, "outbound"),
		eq(messages.status, "queued"),
		exists(
			db
				.select({ id: outboundJobs.id })
				.from(outboundJobs)
				.where(and(eq(outboundJobs.messageId, messages.id), eq(outboundJobs.status, "queued"), isNotNull(outboundJobs.scheduledAt))),
		),
	)!;
}

/** When a queued outbound message is scheduled to go out; null when it is not scheduled. */
export async function getScheduledTime(db: ReturnType<typeof getDb>, messageId: string): Promise<Date | null> {
	const [job] = await db
		.select({ scheduledAt: outboundJobs.scheduledAt })
		.from(outboundJobs)
		.where(and(eq(outboundJobs.messageId, messageId), eq(outboundJobs.status, "queued"), isNotNull(outboundJobs.scheduledAt)))
		.limit(1);
	return job?.scheduledAt ?? null;
}

/** Which of these waiting messages are held because the daily sending limit was reached. */
export async function getHeldSends(db: ReturnType<typeof getDb>, messageIds: string[]): Promise<Map<string, Date>> {
	const held = new Map<string, Date>();
	for (let i = 0; i < messageIds.length; i += 90) {
		const jobs = await db
			.select({ messageId: outboundJobs.messageId, scheduledAt: outboundJobs.scheduledAt })
			.from(outboundJobs)
			// `error` on a waiting job is only ever the limit message of the attempt that was held.
			.where(and(inArray(outboundJobs.messageId, messageIds.slice(i, i + 90)), eq(outboundJobs.status, "queued"), isNotNull(outboundJobs.scheduledAt), isNotNull(outboundJobs.error)));
		for (const job of jobs) if (job.messageId && job.scheduledAt) held.set(job.messageId, job.scheduledAt);
	}
	return held;
}

/** Moves a still-queued scheduled send to a new time. Returns the job id so the caller can
 * wake the queue at the new time, or null when the send already left the queue. */
export async function rescheduleScheduledSend(db: ReturnType<typeof getDb>, messageId: string, scheduledAt: Date): Promise<string | null> {
	const [job] = await db
		.update(outboundJobs)
		// A new time chosen by the user replaces the reason the message was held.
		.set({ scheduledAt, error: null, updatedAt: new Date() })
		.where(and(eq(outboundJobs.messageId, messageId), eq(outboundJobs.status, "queued"), isNotNull(outboundJobs.scheduledAt)))
		.returning({ id: outboundJobs.id });
	return job?.id ?? null;
}

/** Cancels a scheduled send and returns the message to Drafts. Deletes only a job that is
 * still waiting: the queue consumer claims it (queued -> sending) before delivering, so a
 * send already under way is left alone. Returns false when there was nothing to cancel. */
export async function cancelScheduledSend(db: ReturnType<typeof getDb>, messageId: string): Promise<boolean> {
	const deleted = await db
		.delete(outboundJobs)
		.where(and(eq(outboundJobs.messageId, messageId), eq(outboundJobs.status, "queued"), isNotNull(outboundJobs.scheduledAt)))
		.returning({ id: outboundJobs.id });
	if (!deleted.length) return false;
	await db.update(messages).set({ status: "draft" }).where(and(eq(messages.id, messageId), eq(messages.status, "queued")));
	return true;
}
