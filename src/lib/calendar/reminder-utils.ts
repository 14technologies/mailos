/** Offsets the event editor offers, in minutes before the start. */
export const REMINDER_MINUTE_OPTIONS = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080] as const;

export const MAX_REMINDER_MINUTES = 10080;

/** Reminder offset from untrusted input: a whole number of minutes in range, otherwise no reminder. */
export function normalizeReminderMinutes(value: unknown): number | null {
	return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_REMINDER_MINUTES ? value : null;
}

/**
 * How long after its start an occurrence may still be reminded of. It covers "At time of event" (the cron
 * that sees it runs at or after the start) and runs that come late.
 */
export const REMINDER_GRACE_MS = 30 * 60_000;

/** Whether an occurrence needs its reminder now. The five-minute cron keeps `lastRemindedStart`, so each one is due once. */
export function isReminderDue(input: { start: Date; leadMs: number; lastRemindedStart: Date | null; updatedAt: Date; now: Date }): boolean {
	const start = input.start.getTime();
	const now = input.now.getTime();
	if (start - input.leadMs > now || start <= now - REMINDER_GRACE_MS) return false;
	if (input.lastRemindedStart && start <= input.lastRemindedStart.getTime()) return false;
	// Saved after it had already begun: the user knows about it.
	return start > now || input.updatedAt.getTime() <= start;
}

/** Push body: when the occurrence starts in the event's zone, then the place if it has one. */
export function formatReminderBody(startsAt: Date, timeZone: string, location: string): string {
	let time: string;
	try {
		time = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone }).format(startsAt);
	} catch {
		time = startsAt.toISOString();
	}
	const place = location.trim();
	return place ? `${time} · ${place}` : time;
}
