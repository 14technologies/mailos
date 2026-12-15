/**
 * When each message of a bulk send goes out. Pure functions only, so the plan can be tested without a database.
 *
 * Rules, in order: never before the start time; at least the chosen gap after the previous message
 * (a random gap between the minimum and maximum, so sends do not look machine-timed); only on the
 * chosen weekdays and between the chosen hours, in the campaign's time zone; and no more than the
 * daily limit on any one local day.
 */

export type CampaignSchedule = {
	/** IANA time zone the sending window and daily limit are counted in, such as "Europe/London". */
	timeZone: string;
	/** ISO time; null starts as soon as the campaign is started. */
	startAt: string | null;
	dailyLimit: number;
	minGapSeconds: number;
	maxGapSeconds: number;
	/** "HH:MM", 24-hour, inclusive start and exclusive end. Equal values mean all day. */
	windowStart: string;
	windowEnd: string;
	/** Weekdays allowed, 0 = Sunday … 6 = Saturday. */
	days: number[];
};

export const SCHEDULE_LIMITS = {
	maxDailyLimit: 2000,
	minGapSeconds: 10,
	maxGapSeconds: 24 * 60 * 60,
} as const;

export const DEFAULT_SCHEDULE: CampaignSchedule = {
	timeZone: "UTC",
	startAt: null,
	dailyLimit: 50,
	minGapSeconds: 120,
	maxGapSeconds: 300,
	windowStart: "09:00",
	windowEnd: "17:00",
	days: [1, 2, 3, 4, 5],
};

type LocalParts = { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number };

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
	let formatter = formatters.get(timeZone);
	if (!formatter) {
		formatter = new Intl.DateTimeFormat("en-US", {
			timeZone,
			hourCycle: "h23",
			year: "numeric", month: "numeric", day: "numeric",
			hour: "numeric", minute: "numeric", second: "numeric",
			weekday: "short",
		});
		formatters.set(timeZone, formatter);
	}
	return formatter;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function isValidTimeZone(timeZone: string): boolean {
	try {
		formatterFor(timeZone);
		return true;
	} catch {
		return false;
	}
}

export function localParts(date: Date, timeZone: string): LocalParts {
	const parts: Record<string, string> = {};
	for (const part of formatterFor(timeZone).formatToParts(date)) parts[part.type] = part.value;
	return {
		year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
		hour: Number(parts.hour) % 24, minute: Number(parts.minute), second: Number(parts.second),
		weekday: WEEKDAYS[parts.weekday] ?? 0,
	};
}

/** The instant whose wall-clock time in `timeZone` is the given date and time (the earlier one on a DST overlap). */
export function zonedTime(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
	const wanted = Date.UTC(year, month - 1, day, hour, minute);
	let guess = wanted;
	for (let i = 0; i < 3; i++) {
		const p = localParts(new Date(guess), timeZone);
		const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
		if (shown === wanted) break;
		guess += wanted - shown;
	}
	return new Date(guess);
}

function minutesOf(value: string): number {
	const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
	if (!match) return 0;
	return Math.min(24 * 60, Number(match[1]) * 60 + Number(match[2]));
}

/** Start of the local calendar day containing `date`. */
export function localDayStart(date: Date, timeZone: string): Date {
	const p = localParts(date, timeZone);
	return zonedTime(p.year, p.month, p.day, 0, 0, timeZone);
}

function addLocalDays(date: Date, days: number, timeZone: string): { year: number; month: number; day: number; weekday: number } {
	const p = localParts(date, timeZone);
	const shifted = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
	return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate(), weekday: shifted.getUTCDay() };
}

/** Moves `candidate` forward into the next allowed sending window (unchanged when it already is in one). */
export function fitToWindow(candidate: Date, schedule: CampaignSchedule): Date {
	const days = schedule.days.length ? schedule.days : [0, 1, 2, 3, 4, 5, 6];
	const start = minutesOf(schedule.windowStart);
	let end = minutesOf(schedule.windowEnd);
	if (end <= start) end = start === end ? start + 24 * 60 : end + 24 * 60;
	for (let offset = 0; offset <= 8; offset++) {
		const day = addLocalDays(candidate, offset, schedule.timeZone);
		if (!days.includes(day.weekday)) continue;
		const open = zonedTime(day.year, day.month, day.day, Math.floor(start / 60), start % 60, schedule.timeZone);
		const close = new Date(open.getTime() + (end - start) * 60_000);
		if (candidate.getTime() < open.getTime()) return open;
		if (candidate.getTime() < close.getTime()) return candidate;
	}
	return candidate;
}

/** The first allowed window opening on a later local day than `date`. */
export function nextDayOpening(date: Date, schedule: CampaignSchedule): Date {
	const next = addLocalDays(date, 1, schedule.timeZone);
	return fitToWindow(zonedTime(next.year, next.month, next.day, 0, 0, schedule.timeZone), schedule);
}

export function randomGapSeconds(schedule: CampaignSchedule, random: () => number = Math.random): number {
	const low = Math.max(SCHEDULE_LIMITS.minGapSeconds, Math.min(schedule.minGapSeconds, schedule.maxGapSeconds));
	const high = Math.max(low, schedule.maxGapSeconds);
	return low + Math.round((high - low) * random());
}

/**
 * The send time for the next message.
 * @param previous when the previous message of this campaign was planned, or null for the first one
 * @param countOnDay how many messages are already planned on the local day of a given instant
 */
export function planNextSend(
	schedule: CampaignSchedule,
	now: Date,
	previous: Date | null,
	countOnDay: (dayStart: Date) => number,
	random: () => number = Math.random,
): Date {
	let candidate = new Date(Math.max(now.getTime(), schedule.startAt ? new Date(schedule.startAt).getTime() : 0));
	if (previous) candidate = new Date(Math.max(candidate.getTime(), previous.getTime() + randomGapSeconds(schedule, random) * 1000));
	candidate = fitToWindow(candidate, schedule);
	const limit = Math.max(1, Math.min(SCHEDULE_LIMITS.maxDailyLimit, Math.floor(schedule.dailyLimit)));
	for (let i = 0; i < 400 && countOnDay(localDayStart(candidate, schedule.timeZone)) >= limit; i++) {
		candidate = nextDayOpening(candidate, schedule);
	}
	return candidate;
}

/** Reads a stored schedule, falling back to defaults and clamping every value to the allowed range. */
export function normalizeSchedule(value: Partial<CampaignSchedule> | null | undefined): CampaignSchedule {
	const v = value ?? {};
	const timeZone = typeof v.timeZone === "string" && isValidTimeZone(v.timeZone) ? v.timeZone : DEFAULT_SCHEDULE.timeZone;
	const clampInt = (n: unknown, min: number, max: number, fallback: number) => {
		const num = typeof n === "number" ? n : Number(n);
		return Number.isFinite(num) ? Math.min(max, Math.max(min, Math.round(num))) : fallback;
	};
	const minGap = clampInt(v.minGapSeconds, SCHEDULE_LIMITS.minGapSeconds, SCHEDULE_LIMITS.maxGapSeconds, DEFAULT_SCHEDULE.minGapSeconds);
	const maxGap = Math.max(minGap, clampInt(v.maxGapSeconds, SCHEDULE_LIMITS.minGapSeconds, SCHEDULE_LIMITS.maxGapSeconds, DEFAULT_SCHEDULE.maxGapSeconds));
	const time = (s: unknown, fallback: string) => typeof s === "string" && /^([01]?\d|2[0-3]):[0-5]\d$|^24:00$/.test(s.trim()) ? s.trim() : fallback;
	const days = Array.isArray(v.days) ? [...new Set(v.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : DEFAULT_SCHEDULE.days;
	const startAt = typeof v.startAt === "string" && !Number.isNaN(Date.parse(v.startAt)) ? new Date(v.startAt).toISOString() : null;
	return {
		timeZone,
		startAt,
		dailyLimit: clampInt(v.dailyLimit, 1, SCHEDULE_LIMITS.maxDailyLimit, DEFAULT_SCHEDULE.dailyLimit),
		minGapSeconds: minGap,
		maxGapSeconds: maxGap,
		windowStart: time(v.windowStart, DEFAULT_SCHEDULE.windowStart),
		windowEnd: time(v.windowEnd, DEFAULT_SCHEDULE.windowEnd),
		days: days.length ? days : DEFAULT_SCHEDULE.days,
	};
}
