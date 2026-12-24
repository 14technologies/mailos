import { and, asc, eq, gt, isNotNull, isNull, lt, lte, ne, or } from "drizzle-orm";
import { getDb } from "@/db";
import { calendarEvents, users } from "@/db/schema";
import { isMissingColumnError } from "@/lib/database-errors";
import { notifyUserOfReminder } from "@/lib/realtime/utils";
import { normalizeTimeZone } from "@/lib/time/utils";
import { expandToolEvents } from "./tool-occurrences";
import { MAX_REMINDER_MINUTES, REMINDER_GRACE_MS, formatReminderBody, isReminderDue } from "./reminder-utils";

/** Events read per query; a run goes through all of them page by page. */
const REMINDER_PAGE = 500;
/** Occurrences reminded per event per run, so a long lead time on a daily event cannot flood a device. */
const MAX_OCCURRENCES_PER_EVENT = 3;

/**
 * Five-minute cron: reminds of each occurrence whose start minus the event's reminder offset has passed. An
 * occurrence that just started still counts, so "At time of event" and a late run are delivered too. The
 * occurrence start is claimed on the row before sending, so overlapping runs and retries never notify twice.
 */
export async function runCalendarReminders(env: CloudflareEnv, now: Date): Promise<void> {
	try {
		const db = getDb(env);
		const horizon = new Date(now.getTime() + MAX_REMINDER_MINUTES * 60_000);
		const earliest = new Date(now.getTime() - REMINDER_GRACE_MS);
		for (let after = ""; ; ) {
			const rows = await db
				.select({ event: calendarEvents, userTimeZone: users.timeZone })
				.from(calendarEvents)
				// Accounts with Calendar hidden get no reminders: they cannot open the event anyway.
				.innerJoin(users, and(eq(users.id, calendarEvents.userId), eq(users.calendarEnabled, true), eq(users.disabled, false)))
				.where(and(
					gt(calendarEvents.id, after),
					isNotNull(calendarEvents.reminderMinutes),
					lte(calendarEvents.startsAt, horizon),
					or(ne(calendarEvents.repeat, "none"), gt(calendarEvents.startsAt, earliest)),
					or(isNull(calendarEvents.repeatUntil), gt(calendarEvents.repeatUntil, earliest)),
				))
				.orderBy(asc(calendarEvents.id))
				.limit(REMINDER_PAGE);

			for (const { event, userTimeZone } of rows) await remindOfEvent(env, event, userTimeZone, now, earliest);
			if (rows.length < REMINDER_PAGE) return;
			after = rows[rows.length - 1].event.id;
		}
	} catch (error) {
		// Before migrations 0078/0080 the reminder and calendar_enabled columns do not exist; nothing to remind about yet.
		if (!isMissingColumnError(error)) throw error;
	}
}

async function remindOfEvent(env: CloudflareEnv, event: typeof calendarEvents.$inferSelect, userTimeZone: string | null, now: Date, earliest: Date): Promise<void> {
	const leadMs = (event.reminderMinutes ?? 0) * 60_000;
	const due = expandToolEvents([event], earliest, new Date(now.getTime() + leadMs + 1))
		.map((occurrence) => ({ id: occurrence.id, start: new Date(occurrence.startsAt) }))
		.filter((occurrence) => isReminderDue({ start: occurrence.start, leadMs, lastRemindedStart: event.lastRemindedStart, updatedAt: event.updatedAt, now }))
		.slice(0, MAX_OCCURRENCES_PER_EVENT);
	if (!due.length) return;

	const newest = due[due.length - 1].start;
	const claimed = await getDb(env)
		.update(calendarEvents)
		.set({ lastRemindedStart: newest })
		.where(and(
			eq(calendarEvents.id, event.id),
			or(isNull(calendarEvents.lastRemindedStart), lt(calendarEvents.lastRemindedStart, newest)),
		))
		.returning({ id: calendarEvents.id });
	if (!claimed.length) return;

	const timeZone = normalizeTimeZone(userTimeZone ?? event.timeZone);
	for (const occurrence of due) {
		await notifyUserOfReminder(env, event.userId, {
			type: "calendar_reminder",
			eventId: occurrence.id,
			title: event.title.slice(0, 180),
			startsAt: occurrence.start.toISOString(),
			timeZone,
			location: event.location.trim().slice(0, 200),
			url: `/calendar?event=${encodeURIComponent(occurrence.id)}`,
			summary: formatReminderBody(occurrence.start, timeZone, event.location.slice(0, 200)),
		});
	}
}
