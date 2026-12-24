import { and, eq, gte, lt, ne, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { calendarEvents } from "@/db/schema";
import { getEnv } from "@/lib/cloudflare";
import { newId } from "@/lib/ids";
import { findInvitationSender, MAX_EVENT_GUESTS, parseGuests, sendInvitations } from "@/lib/calendar/invitations";
import { normalizeCalendarColor } from "@/lib/calendar/colors";
import { normalizeReminderMinutes } from "@/lib/calendar/reminder-utils";
import { DEFAULT_REPEAT_DAYS, normalizeCalendarRepeat, normalizeCalendarRepeatDays } from "@/lib/calendar/recurrence";
import type { CalendarEventInput } from "./types";
import { getRequestTimeZone, normalizeTimeZone } from "@/lib/time/utils";
import { authorizeCalendarRequest, calendarKeyCanSendInvitations } from "@/lib/calendar/api-auth";

export async function GET(request: Request) {
	const env = getEnv();
	const { user, error } = await authorizeCalendarRequest(env, request, "calendar:read");
	if (error) return error;
	const url = new URL(request.url);
	const start = new Date(url.searchParams.get("start") ?? Date.now());
	const end = new Date(url.searchParams.get("end") ?? start.getTime() + 31 * 86_400_000);
	const events = await getDb(env).select().from(calendarEvents).where(and(eq(calendarEvents.userId, user.id), lt(calendarEvents.startsAt, end), or(gte(calendarEvents.endsAt, start), ne(calendarEvents.repeat, "none")))).orderBy(calendarEvents.startsAt);
	return NextResponse.json({ events });
}

export async function POST(request: Request) {
	const env = getEnv();
	const { user, key, error } = await authorizeCalendarRequest(env, request, "calendar:write");
	if (error) return error;
	const input = await request.json() as CalendarEventInput;
	const startsAt = new Date(input.startsAt);
	const endsAt = new Date(input.endsAt);
	if (!input.title?.trim() || Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) return NextResponse.json({ error: "Enter a title and valid event times" }, { status: 400 });
	const repeat = normalizeCalendarRepeat(input.repeat);
	const repeatDays = repeat === "weekdays" ? normalizeCalendarRepeatDays(input.repeatDays ?? DEFAULT_REPEAT_DAYS) : [];
	if (repeat === "weekdays" && repeatDays.length === 0) return NextResponse.json({ error: "Choose at least one weekday" }, { status: 400 });
	const { guests: attendees, invalid } = parseGuests(input.attendees);
	if (attendees.length > MAX_EVENT_GUESTS) return NextResponse.json({ error: `An event can have at most ${MAX_EVENT_GUESTS} guests` }, { status: 400 });
	if (attendees.length && input.mailboxId && !calendarKeyCanSendInvitations(key, input.mailboxId)) return NextResponse.json({ error: "Sending invitations requires mail send permission for this mailbox" }, { status: 403 });
	// An API key only emails guests from a mailbox it names; a person's events fall back to their main mailbox.
	const sender = attendees.length && (input.mailboxId || !key) ? await findInvitationSender(env, user, { mailboxId: input.mailboxId, from: input.from, fallback: !key }) : null;
	const now = new Date();
	const event = { id: newId("evt"), userId: user.id, mailboxId: sender?.mailboxId ?? input.mailboxId ?? null, title: input.title.trim(), description: input.description?.trim() ?? "", location: input.location?.trim() ?? "", attendees: JSON.stringify(attendees), color: normalizeCalendarColor(input.color), repeat, repeatDays: JSON.stringify(repeatDays), repeatAnchorDay: repeat === "monthly" && Number.isInteger(input.repeatAnchorDay) && input.repeatAnchorDay! >= 1 && input.repeatAnchorDay! <= 31 ? input.repeatAnchorDay! : null, reminderMinutes: normalizeReminderMinutes(input.reminderMinutes), startsAt, endsAt };
	const savedEvent = { ...event, timeZone: input.timeZone ? normalizeTimeZone(input.timeZone) : getRequestTimeZone(request, user.timeZone) };
	const row = { ...savedEvent, repeatUntil: null, excludedOccurrences: "[]", lastRemindedStart: null, createdAt: now, updatedAt: now };
	await getDb(env).insert(calendarEvents).values(row);
	// The event is saved: from here on a mail problem is reported, never turned into an error that invites a second save.
	const wantsMail = attendees.length > 0 && (!key || !!input.mailboxId);
	const failed = sender ? await sendInvitations(env, { event: row, sender, guests: attendees, kind: "invite" }) : wantsMail ? attendees : [];
	return NextResponse.json({ event: savedEvent, undelivered: [...invalid, ...failed] });
}
