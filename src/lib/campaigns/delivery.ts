import { and, eq, exists, gte, inArray, isNotNull, ne, notExists } from "drizzle-orm";
import { getDb } from "@/db";
import { campaignRecipients, campaigns, campaignSuppressions, messages, outboundJobs } from "@/db/schema";
import { localDayStart, normalizeSchedule, planNextSend, type CampaignSchedule } from "./schedule";

type Db = ReturnType<typeof getDb>;

/**
 * Takes a campaign email back out of the outbound queue and gives its recipient a new state. The message
 * is deleted: a campaign email is built again when it is sent. Returns false when it is already sending.
 * It is one transaction: a campaign run that saw the job gone and the recipient still queued would take this
 * for an email the user cancelled, and skip the recipient for good.
 */
export async function takeBackQueued(
	db: Db,
	recipient: { id: string; messageId: string },
	values: Pick<typeof campaignRecipients.$inferInsert, "status"> & { error?: string | null },
): Promise<boolean> {
	// A message that still waits and has no job any more is the one whose job was deleted here.
	const waiting = and(eq(messages.id, recipient.messageId), eq(messages.status, "queued"), notExists(
		db.select({ id: outboundJobs.id }).from(outboundJobs).where(eq(outboundJobs.messageId, recipient.messageId)),
	));
	const [deleted] = await db.batch([
		db.delete(outboundJobs)
			.where(and(eq(outboundJobs.messageId, recipient.messageId), eq(outboundJobs.status, "queued"), isNotNull(outboundJobs.scheduledAt)))
			.returning({ id: outboundJobs.id }),
		db.update(campaignRecipients)
			.set({ ...values, messageId: null, scheduledFor: null })
			.where(and(
				eq(campaignRecipients.id, recipient.id),
				inArray(campaignRecipients.status, ["queued", "unsubscribed"]),
				exists(db.select({ id: messages.id }).from(messages).where(waiting)),
			)),
		db.delete(messages).where(waiting),
	]);
	return deleted.length > 0;
}

/**
 * The last check before a campaign email goes out. The recipient may have unsubscribed, or the campaign may
 * have been paused, cancelled or deleted, since it was queued. Returns true when the email was withdrawn.
 */
export async function withdrawBlockedCampaignMessage(env: CloudflareEnv, recipientId: string | undefined, messageId: string): Promise<boolean> {
	if (!recipientId) return false;
	const db = getDb(env);
	const [recipient] = await db
		.select({ email: campaignRecipients.email, status: campaignRecipients.status, userId: campaigns.userId, campaignStatus: campaigns.status })
		.from(campaignRecipients)
		.innerJoin(campaigns, eq(campaignRecipients.campaignId, campaigns.id))
		.where(eq(campaignRecipients.id, recipientId))
		.limit(1);
	const unsubscribed = !!recipient && (recipient.status === "unsubscribed" || await isSuppressed(db, recipient.userId, recipient.email));
	if (recipient && !unsubscribed && recipient.campaignStatus !== "paused" && recipient.campaignStatus !== "cancelled") return false;
	await takeBackQueued(db, { id: recipientId, messageId }, unsubscribed ? { status: "unsubscribed", error: "Unsubscribed" } : { status: "pending" });
	return true;
}

async function isSuppressed(db: Db, userId: string, email: string): Promise<boolean> {
	const [row] = await db
		.select({ id: campaignSuppressions.id })
		.from(campaignSuppressions)
		.where(and(eq(campaignSuppressions.userId, userId), eq(campaignSuppressions.email, email.toLowerCase())))
		.limit(1);
	return !!row;
}

/**
 * The new send time of a campaign email that met the daily sending limit: the first moment after `reset`
 * that fits the campaign's hours, days, daily limit and gap, behind its other planned emails. Null when the
 * campaign is gone.
 */
export async function holdCampaignRecipient(env: CloudflareEnv, recipientId: string, reset: Date): Promise<Date | null> {
	const db = getDb(env);
	const [row] = await db
		.select({ campaignId: campaigns.id, settings: campaigns.settings })
		.from(campaignRecipients)
		.innerJoin(campaigns, eq(campaignRecipients.campaignId, campaigns.id))
		.where(eq(campaignRecipients.id, recipientId))
		.limit(1);
	if (!row) return null;
	const schedule = parseSchedule(row.settings);
	const planned = await db
		.select({ scheduledFor: campaignRecipients.scheduledFor })
		.from(campaignRecipients)
		.where(and(
			eq(campaignRecipients.campaignId, row.campaignId),
			inArray(campaignRecipients.status, ["queued", "sent", "failed"]),
			ne(campaignRecipients.id, recipientId),
			isNotNull(campaignRecipients.scheduledFor),
			gte(campaignRecipients.scheduledFor, localDayStart(reset, schedule.timeZone)),
		));
	const slot = planAfter(schedule, reset, planned.map((item) => item.scheduledFor as Date));
	await db.update(campaignRecipients).set({ scheduledFor: slot }).where(and(eq(campaignRecipients.id, recipientId), eq(campaignRecipients.status, "queued")));
	// The rest of the campaign is planned again behind this email instead of also meeting the limit today.
	await db.update(campaigns).set({ nextSendAt: null }).where(eq(campaigns.id, row.campaignId));
	return slot;
}

/** The next slot at or after `from`, given the times this campaign already has emails planned for. */
export function planAfter(schedule: CampaignSchedule, from: Date, planned: Date[], random?: () => number): Date {
	const perDay = new Map<number, number>();
	let previous: Date | null = null;
	for (const time of planned) {
		const day = localDayStart(time, schedule.timeZone).getTime();
		perDay.set(day, (perDay.get(day) ?? 0) + 1);
		if (!previous || time > previous) previous = time;
	}
	return planNextSend(schedule, from, previous, (day) => perDay.get(day.getTime()) ?? 0, random);
}

function parseSchedule(settings: string): CampaignSchedule {
	try {
		return normalizeSchedule((JSON.parse(settings) as { schedule?: Partial<CampaignSchedule> }).schedule);
	} catch {
		return normalizeSchedule(null);
	}
}
