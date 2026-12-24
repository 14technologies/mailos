import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domains, mailboxAccess, mailboxes } from "@/db/schema";
import { isTeamMailboxSharingEnabled } from "@/lib/mailboxes/access-utils";
import type { NewMessageNotification, AgentDraftNotification, CalendarReminderNotification, RealtimeNotificationRequest } from "./types";
import { sendPushContent, sendPushNotifications } from "@/lib/push/server";
import { sendNativePush, sendNativeReminder } from "@/lib/push/native";

/** A phone that was offline still gets the reminder for this long; after that it would only confuse. */
const REMINDER_TTL_SECONDS = 60 * 60;

export function getSessionTokenFromRequest(request: Request): string | undefined {
	const cookie = request.headers.get("Cookie");
	if (!cookie) return undefined;

	for (const part of cookie.split(";")) {
		const [name, ...valueParts] = part.trim().split("=");
		if (name === "ep_session") {
			const value = valueParts.join("=");
			return value ? decodeURIComponent(value) : undefined;
		}
	}

	return undefined;
}

export async function getMailboxNotificationUserIds(
	env: CloudflareEnv,
	mailboxId: string,
	ownerUserId: string,
): Promise<string[]> {
	const db = getDb(env);
	const mailboxRows = await db
		.select({ domainOwnerUserId: domains.userId, type: mailboxes.type })
		.from(mailboxes)
		.innerJoin(domains, eq(mailboxes.domainId, domains.id))
		.where(eq(mailboxes.id, mailboxId))
		.limit(1);
	const sharedUserIds = mailboxRows[0]?.type === "shared" && await isTeamMailboxSharingEnabled(db)
		? (await db
			.select({ userId: mailboxAccess.userId })
			.from(mailboxAccess)
			.where(eq(mailboxAccess.mailboxId, mailboxId)))
			.map((access) => access.userId)
		: [];

	return [
		...new Set([
			ownerUserId,
			mailboxRows[0]?.domainOwnerUserId,
			...sharedUserIds,
		].filter((userId): userId is string => !!userId)),
	];
}

/** Shows the payload in every open MailOS window of the user. */
async function publishToUser(env: CloudflareEnv, userId: string, payload: RealtimeNotificationRequest["payload"]): Promise<void> {
	// Next dev uses a bindings-only proxy; realtime delivery runs in worker.ts.
	if (!env.REALTIME) return;
	await env.REALTIME.getByName(userId).fetch("https://mailos-realtime/notify", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
}

/** Sends one calendar reminder through every channel the user has; one failing never stops the others. */
export async function notifyUserOfReminder(env: CloudflareEnv, userId: string, reminder: CalendarReminderNotification): Promise<void> {
	const results = await Promise.allSettled([
		publishToUser(env, userId, reminder),
		sendPushContent(env, [userId], {
			title: reminder.title,
			body: reminder.summary,
			tag: `calendar:${reminder.eventId}`,
			url: reminder.url,
			startsAt: reminder.startsAt,
			timeZone: reminder.timeZone,
			location: reminder.location,
		}, { ttlSeconds: REMINDER_TTL_SECONDS, urgency: "high" }),
		sendNativeReminder(env, userId, reminder),
	]);
	for (const result of results) {
		if (result.status === "rejected") console.error("Calendar reminder delivery failed", result.reason);
	}
}

export async function notifyUsersOfNewMessage(
	env: CloudflareEnv,
	userIds: string[],
	payload: NewMessageNotification | AgentDraftNotification,
): Promise<void> {
	if (!env.REALTIME) return;
	const results = await Promise.allSettled([
		...userIds.map((userId) => publishToUser(env, userId, payload)),
		...(payload.type === "agent_draft" ? [] : [sendPushNotifications(env, userIds, payload), sendNativePush(env, userIds, payload)]),
	]);
	for (const result of results) {
		if (result.status === "rejected") console.error("New-message notification failed", result.reason);
	}
}
