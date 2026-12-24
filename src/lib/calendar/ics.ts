import type { calendarEvents } from "@/db/schema";
import { normalizeTimeZone, zonedDateFields } from "@/lib/time/utils";
import { parseCalendarRepeatDays, parseExcludedOccurrences } from "./recurrence";
import { expandToolEvents } from "./tool-occurrences";
import { createVTimeZone, formatLocalTime } from "./vtimezone";

type EventRow = typeof calendarEvents.$inferSelect;

export type CalendarInvitationInput = {
	event: EventRow;
	method: "REQUEST" | "CANCEL";
	organizer: { address: string; name: string };
	/** Only the guest who receives the file, so guests do not see each other's addresses. */
	attendee: string;
	now?: Date;
};

export const CALENDAR_FILE_NAME = "invite.ics";

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const MAX_LINE_BYTES = 75;
const FAR_FUTURE_MS = 20 * 366 * 86_400_000;
const encoder = new TextEncoder();

export function escapeCalendarText(value: string): string {
	return value
		.replace(/\r\n?/g, "\n")
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
		.replace(/\\/g, "\\\\")
		.replace(/;/g, "\\;")
		.replace(/,/g, "\\,")
		.replace(/\n/g, "\\n");
}

/** A quoted parameter value; quotes and control characters cannot be written inside one. */
function parameter(value: string): string {
	// eslint-disable-next-line no-control-regex
	return `"${value.replace(/[\u0000-\u001f\u007f"]/g, " ").trim()}"`;
}

/** Lines longer than 75 bytes continue on the next line after a space, without splitting a character. */
export function foldCalendarLine(line: string): string {
	const parts: string[] = [];
	let current = "";
	let size = 0;
	for (const char of line) {
		const bytes = encoder.encode(char).length;
		if (size + bytes > MAX_LINE_BYTES) {
			parts.push(current);
			current = "";
			size = 1;
		}
		current += char;
		size += bytes;
	}
	return [...parts, current].join("\r\n ");
}

function formatUtc(value: Date): string {
	return `${formatLocalTime(value)}Z`;
}

/** The next occurrence that has not ended at `after`, or null when none is left. */
export function nextOccurrence(event: EventRow, after: Date): { startsAt: Date; endsAt: Date } | null {
	const [found] = expandToolEvents([event], after, new Date(after.getTime() + FAR_FUTURE_MS), 1);
	return found ? { startsAt: new Date(found.startsAt), endsAt: new Date(found.endsAt) } : null;
}

/** Whether `at` is the start of one of the event's occurrences. */
export function hasOccurrenceAt(event: EventRow, at: Date): boolean {
	return expandToolEvents([event], at, new Date(at.getTime() + 1)).some((occurrence) => Date.parse(occurrence.startsAt) === at.getTime());
}

function recurrenceRule(event: EventRow, first: Date, timeZone: string): string {
	const until = event.repeatUntil ? `;UNTIL=${formatUtc(new Date(event.repeatUntil.getTime() - 1000))}` : "";
	if (event.repeat === "weekdays") return `FREQ=WEEKLY;BYDAY=${parseCalendarRepeatDays(event.repeatDays).map((day) => WEEKDAYS[day]).join(",")}${until}`;
	if (event.repeat === "monthly") {
		const day = event.repeatAnchorDay ?? zonedDateFields(first, timeZone).getUTCDate();
		// MailOS uses the last day of a month that is too short; a plain BYMONTHDAY would skip that month.
		const days = day <= 28 ? `BYMONTHDAY=${day}` : day === 31 ? "BYMONTHDAY=-1" : `BYMONTHDAY=${Array.from({ length: day - 27 }, (_, index) => 28 + index).join(",")};BYSETPOS=-1`;
		return `FREQ=MONTHLY;${days}${until}`;
	}
	return `FREQ=${event.repeat === "daily" ? "DAILY" : "WEEKLY"}${until}`;
}

function timeLines(event: EventRow): { timeZone: string[]; event: string[] } {
	// The series may start on a day it skips; calendar apps always count DTSTART as an occurrence.
	const first = event.repeat === "none" ? null : nextOccurrence(event, event.startsAt);
	if (!first) return { timeZone: [], event: [`DTSTART:${formatUtc(event.startsAt)}`, `DTEND:${formatUtc(event.endsAt)}`] };
	const zone = normalizeTimeZone(event.timeZone);
	const utc = zone === "UTC";
	// A fixed offset such as "+05:30" is a valid zone name, but its colon would end the parameter.
	const zoneName = zone.includes(":") ? parameter(zone) : zone;
	const local = (name: string, value: Date) => utc ? `${name}:${formatUtc(value)}` : `${name};TZID=${zoneName}:${formatLocalTime(zonedDateFields(value, zone))}`;
	const skipped = parseExcludedOccurrences(event.excludedOccurrences)
		.filter((time) => time > first.startsAt.getTime() && (!event.repeatUntil || time < event.repeatUntil.getTime()))
		.sort((a, b) => a - b);
	return {
		timeZone: utc ? [] : createVTimeZone(zone, first.startsAt),
		event: [
			local("DTSTART", first.startsAt),
			local("DTEND", first.endsAt),
			`RRULE:${recurrenceRule(event, first.startsAt, zone)}`,
			...skipped.map((time) => local("EXDATE", new Date(time))),
		],
	};
}

/** Grows with every saved change, which is how calendar apps tell an update from an old copy. */
function sequence(event: EventRow): number {
	return Math.max(0, Math.floor((event.updatedAt.getTime() - event.createdAt.getTime()) / 1000));
}

/** The calendar file (RFC 5545 and 5546) for one guest of an event. */
export function createCalendarInvitation({ event, method, organizer, attendee, now = new Date() }: CalendarInvitationInput): ArrayBuffer {
	const times = timeLines(event);
	const cancelled = method === "CANCEL";
	const lines = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//MailOS//Calendar//EN",
		"CALSCALE:GREGORIAN",
		`METHOD:${method}`,
		...times.timeZone,
		"BEGIN:VEVENT",
		`UID:${event.id}@mailos`,
		`DTSTAMP:${formatUtc(now)}`,
		`SEQUENCE:${sequence(event)}`,
		`STATUS:${cancelled ? "CANCELLED" : "CONFIRMED"}`,
		...times.event,
		`SUMMARY:${escapeCalendarText(event.title)}`,
		...(event.description ? [`DESCRIPTION:${escapeCalendarText(event.description)}`] : []),
		...(event.location ? [`LOCATION:${escapeCalendarText(event.location)}`] : []),
		`ORGANIZER;CN=${parameter(organizer.name || organizer.address)}:mailto:${organizer.address}`,
		`ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=${cancelled ? "FALSE" : "TRUE"};CN=${parameter(attendee)}:mailto:${attendee}`,
		"TRANSP:OPAQUE",
		"END:VEVENT",
		"END:VCALENDAR",
	];
	return encoder.encode(`${lines.map(foldCalendarLine).join("\r\n")}\r\n`).buffer as ArrayBuffer;
}
