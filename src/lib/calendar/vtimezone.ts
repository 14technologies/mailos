import { zonedDateFields } from "@/lib/time/utils";

const DAY_MS = 86_400_000;
/** Shorter than any daylight-saving period in use, so no change is stepped over. */
const SCAN_STEP_MS = 10 * DAY_MS;
/** Enough years to tell a fixed rule ("last Sunday of March") from dates set year by year. */
const SCAN_YEARS = 7;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

type Transition = { at: number; from: number; to: number };

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

/** The wall-clock fields of a "zoned" date as an iCalendar local time. */
export function formatLocalTime(fields: Date): string {
	return `${pad(fields.getUTCFullYear(), 4)}${pad(fields.getUTCMonth() + 1)}${pad(fields.getUTCDate())}T${pad(fields.getUTCHours())}${pad(fields.getUTCMinutes())}${pad(fields.getUTCSeconds())}`;
}

function offsetAt(at: number, timeZone: string): number {
	const value = new Date(Math.floor(at / 1000) * 1000);
	return zonedDateFields(value, timeZone).getTime() - value.getTime();
}

function formatOffset(offset: number): string {
	const total = Math.abs(Math.round(offset / 1000));
	const seconds = total % 60;
	return `${offset < 0 ? "-" : "+"}${pad(Math.floor(total / 3600))}${pad(Math.floor(total / 60) % 60)}${seconds ? pad(seconds) : ""}`;
}

function findTransitions(timeZone: string, start: number, end: number): Transition[] {
	const found: Transition[] = [];
	let before = offsetAt(start, timeZone);
	for (let at = start; at < end; at += SCAN_STEP_MS) {
		const after = offsetAt(at + SCAN_STEP_MS, timeZone);
		if (after === before) continue;
		let low = at;
		let high = at + SCAN_STEP_MS;
		while (high - low > 1000) {
			const middle = Math.floor((low + high) / 2000) * 1000;
			if (offsetAt(middle, timeZone) === before) low = middle;
			else high = middle;
		}
		found.push({ at: Math.floor(high / 1000) * 1000, from: before, to: after });
		before = after;
	}
	return found;
}

/** `FREQ=YEARLY` for changes that fall on the same weekday of the same month every year, otherwise null. */
function yearlyRule(local: Date[]): string | null {
	const [first] = local;
	const sameRule = local.length >= 5 && local.every((date, index) => date.getUTCFullYear() === first.getUTCFullYear() + index
		&& date.getUTCMonth() === first.getUTCMonth() && date.getUTCDay() === first.getUTCDay()
		&& date.getTime() % DAY_MS === first.getTime() % DAY_MS);
	if (!sameRule) return null;
	const week = (date: Date) => Math.ceil(date.getUTCDate() / 7);
	const isLast = (date: Date) => date.getUTCDate() + 7 > new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
	const position = local.every((date) => week(date) === week(first)) ? week(first) : local.every(isLast) ? -1 : 0;
	return position ? `FREQ=YEARLY;BYMONTH=${first.getUTCMonth() + 1};BYDAY=${position}${WEEKDAYS[first.getUTCDay()]}` : null;
}

function observance(kind: "STANDARD" | "DAYLIGHT", from: number, to: number, local: Date[]): string[] {
	const rule = yearlyRule(local);
	return [
		`BEGIN:${kind}`,
		`DTSTART:${formatLocalTime(local[0])}`,
		`TZOFFSETFROM:${formatOffset(from)}`,
		`TZOFFSETTO:${formatOffset(to)}`,
		...(rule ? [`RRULE:${rule}`] : local.slice(1).map((date) => `RDATE:${formatLocalTime(date)}`)),
		`END:${kind}`,
	];
}

/**
 * The VTIMEZONE a repeating event needs so every calendar app keeps its local time across clock changes.
 * Built from the runtime's own time zone data; `start` is the event's first occurrence.
 */
export function createVTimeZone(timeZone: string, start: Date): string[] {
	const scanStart = Math.floor((start.getTime() - 370 * DAY_MS) / 1000) * 1000;
	const transitions = findTransitions(timeZone, scanStart, start.getTime() + SCAN_YEARS * 365 * DAY_MS);
	const groups = new Map<string, Transition[]>();
	for (const transition of transitions) {
		const key = `${transition.from}:${transition.to}`;
		groups.set(key, [...(groups.get(key) ?? []), transition]);
	}
	const lines = ["BEGIN:VTIMEZONE", `TZID:${timeZone}`];
	if (!transitions.length || transitions[0].at > start.getTime()) {
		const offset = offsetAt(scanStart, timeZone);
		lines.push(...observance("STANDARD", offset, offset, [new Date(0)]));
	}
	for (const group of groups.values()) {
		const { from, to } = group[0];
		lines.push(...observance(to > from ? "DAYLIGHT" : "STANDARD", from, to, group.map(({ at }) => new Date(at + from))));
	}
	return [...lines, "END:VTIMEZONE"];
}
