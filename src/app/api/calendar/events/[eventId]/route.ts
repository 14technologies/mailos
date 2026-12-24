import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { calendarEvents } from "@/db/schema";
import { getEnv } from "@/lib/cloudflare";
import { hasOccurrenceAt, nextOccurrence } from "@/lib/calendar/ics";
import { compareGuests, findInvitationSender, looksSameToGuests, MAX_EVENT_GUESTS, parseGuests, sendInvitations, storedGuests } from "@/lib/calendar/invitations";
import type { CalendarEventInput } from "../types";
import type { CalendarEventRouteParams } from "./types";
import { normalizeCalendarColor } from "@/lib/calendar/colors";
import { normalizeReminderMinutes } from "@/lib/calendar/reminder-utils";
import { DEFAULT_REPEAT_DAYS, normalizeCalendarRepeat, normalizeCalendarRepeatDays, parseCalendarOccurrenceId, parseCalendarRepeatDays, parseExcludedOccurrences } from "@/lib/calendar/recurrence";
import { expandToolEvents } from "@/lib/calendar/tool-occurrences";
import { newId } from "@/lib/ids";
import { getRequestTimeZone, normalizeTimeZone } from "@/lib/time/utils";
import { authorizeCalendarRequest, calendarKeyCanSendInvitations } from "@/lib/calendar/api-auth";

export async function PATCH(request: Request, { params }: CalendarEventRouteParams) {
	const env = getEnv();
	const { user, key, error } = await authorizeCalendarRequest(env, request, "calendar:write");
	if (error) return error;
	const { eventId } = await params;
	const occurrence = parseCalendarOccurrenceId(eventId);
	const input = await request.json() as CalendarEventInput;
	const startsAt = new Date(input.startsAt);
	const endsAt = new Date(input.endsAt);
	const effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : occurrence?.startsAt;
	if (!input.title?.trim() || Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) return NextResponse.json({ error: "Enter a title and valid event times" }, { status: 400 });
	if (effectiveFrom && Number.isNaN(effectiveFrom.getTime())) return NextResponse.json({ error: "Invalid repeat start" }, { status: 400 });
	const db = getDb(env);
	const [existing] = await db.select().from(calendarEvents).where(and(eq(calendarEvents.id, occurrence?.seriesId ?? eventId), eq(calendarEvents.userId, user.id))).limit(1);
	if (!existing) return NextResponse.json({ error: "Event not found" }, { status: 404 });
	const timeZone = input.timeZone ? normalizeTimeZone(input.timeZone) : existing.timeZone ?? getRequestTimeZone(request, user.timeZone);
	if (occurrence && (existing.repeat === "none" || occurrence.startsAt < existing.startsAt || (existing.repeatUntil && occurrence.startsAt >= existing.repeatUntil))) return NextResponse.json({ error: "Occurrence not found" }, { status: 404 });
	if (existing.repeat !== "none" && effectiveFrom && existing.repeatUntil && effectiveFrom >= existing.repeatUntil) return NextResponse.json({ error: "No future occurrences remain" }, { status: 404 });
	const previousGuests = storedGuests(existing);
	const { guests: attendees, invalid } = input.attendees === undefined ? { guests: previousGuests, invalid: [] } : parseGuests(input.attendees);
	if (attendees.length > MAX_EVENT_GUESTS && attendees.length > previousGuests.length) return NextResponse.json({ error: `An event can have at most ${MAX_EVENT_GUESTS} guests` }, { status: 400 });
	const guestChange = compareGuests(previousGuests, attendees);
	// Without a mailbox nobody was invited yet (an event made by an assistant): adding a guest starts it.
	const invitesFrom = existing.mailboxId ?? (guestChange.added.length ? input.mailboxId ?? null : null);
	// An API key only emails guests when it names the sender.
	const sendsMail = !!invitesFrom && (previousGuests.length > 0 || attendees.length > 0) && (!key || !!input.from);
	if (sendsMail && !calendarKeyCanSendInvitations(key, invitesFrom)) return NextResponse.json({ error: "Sending invitations requires mail send permission for this mailbox" }, { status: 403 });
	if (input.moveOccurrenceToPast) {
		if (!occurrence || existing.repeat === "none" || startsAt >= new Date()) return NextResponse.json({ error: "Choose a past time for this occurrence" }, { status: 400 });
		const excluded = parseExcludedOccurrences(existing.excludedOccurrences);
		if (excluded.includes(occurrence.startsAt.getTime())) return NextResponse.json({ error: "Occurrence already moved" }, { status: 409 });
		const now = new Date();
		const moved = { ...existing, id: newId("evt"), title: input.title.trim(), description: input.description?.trim() ?? "", location: input.location?.trim() ?? "", attendees: JSON.stringify(attendees), color: normalizeCalendarColor(input.color ?? existing.color), repeat: "none" as const, repeatDays: "[]", repeatAnchorDay: null, repeatUntil: null, excludedOccurrences: "[]", startsAt, endsAt, createdAt: now, updatedAt: now };
		await db.insert(calendarEvents).values(moved);
		const series = { ...existing, excludedOccurrences: JSON.stringify([...excluded, occurrence.startsAt.getTime()]), updatedAt: now };
		await db.update(calendarEvents).set({ excludedOccurrences: series.excludedOccurrences, updatedAt: now }).where(eq(calendarEvents.id, existing.id));
		// The moved date is over; guests only need to know when a date still ahead is off.
		const sender = sendsMail && previousGuests.length && occurrence.startsAt > now ? await findInvitationSender(env, user, { mailboxId: invitesFrom, from: input.from, fallback: !key }) : null;
		const undelivered = sender ? await sendInvitations(env, { event: series, sender, guests: previousGuests, kind: nextOccurrence(series, now) ? "update" : "cancel" }) : [];
		return NextResponse.json({ ok: true, undelivered: [...invalid, ...undelivered] });
	}
	const repeat = normalizeCalendarRepeat(input.repeat ?? existing.repeat);
	const repeatDays = repeat === "weekdays" ? normalizeCalendarRepeatDays(input.repeatDays ?? (existing.repeat === "weekdays" ? parseCalendarRepeatDays(existing.repeatDays) : DEFAULT_REPEAT_DAYS)) : [];
	if (repeat === "weekdays" && repeatDays.length === 0) return NextResponse.json({ error: "Choose at least one weekday" }, { status: 400 });
	const repeatAnchorDay = repeat === "monthly" && Number.isInteger(input.repeatAnchorDay) && input.repeatAnchorDay! >= 1 && input.repeatAnchorDay! <= 31 ? input.repeatAnchorDay : repeat === "monthly" ? existing.repeatAnchorDay : null;
	const now = new Date();
	const reminderMinutes = input.reminderMinutes === undefined ? existing.reminderMinutes : normalizeReminderMinutes(input.reminderMinutes);
	// Saving a new title or guest must not repeat a reminder that was already sent.
	const lastRemindedStart = reminderMinutes === existing.reminderMinutes && hasOccurrenceAt(existing, startsAt) ? existing.lastRemindedStart : null;
	const event = { ...existing, mailboxId: invitesFrom, timeZone, title: input.title.trim(), description: input.description?.trim() ?? "", location: input.location?.trim() ?? "", attendees: JSON.stringify(attendees), color: normalizeCalendarColor(input.color ?? existing.color), repeat, repeatDays: JSON.stringify(repeatDays), repeatAnchorDay: repeatAnchorDay ?? null, repeatUntil: repeat === "none" ? null : existing.repeatUntil, reminderMinutes, lastRemindedStart, startsAt, endsAt, updatedAt: now };
	const splitAt = existing.repeat !== "none" && effectiveFrom && effectiveFrom > existing.startsAt ? effectiveFrom : null;
	const earlier = splitAt ? { ...existing, repeatUntil: splitAt } : null;
	// Both parts are still ahead only when the change starts at a later date; otherwise the earlier part is history,
	// also while one of its dates is going on right now.
	const continues = !!earlier && !!splitAt && expandToolEvents([earlier], now, splitAt).some((date) => Date.parse(date.startsAt) > now.getTime());
	const changed = { mailboxId: event.mailboxId, title: event.title, description: event.description, location: event.location, attendees: event.attendees, color: event.color, repeat, repeatDays: event.repeatDays, repeatAnchorDay: event.repeatAnchorDay, repeatUntil: event.repeatUntil, reminderMinutes, lastRemindedStart, timeZone, startsAt, endsAt, updatedAt: now };
	const next = continues ? { ...event, id: newId("evt"), createdAt: now } : event;
	if (continues) {
		await db.insert(calendarEvents).values(next);
		await db.update(calendarEvents).set({ repeatUntil: splitAt, updatedAt: now }).where(eq(calendarEvents.id, existing.id));
	} else {
		// The past gets the new row, so the series keeps its ID and guests' calendars replace it instead of adding another.
		if (earlier) await db.insert(calendarEvents).values({ ...earlier, id: newId("evt") });
		await db.update(calendarEvents).set(changed).where(eq(calendarEvents.id, existing.id));
	}

	const wasAhead = !!nextOccurrence(existing, now);
	const isAhead = !!nextOccurrence(next, now);
	if (!sendsMail || (!wasAhead && !isAhead)) return NextResponse.json({ ok: true, undelivered: invalid });
	const mails: Array<Pick<Parameters<typeof sendInvitations>[1], "event" | "guests" | "kind">> = continues
		? [{ event: { ...earlier!, updatedAt: now }, guests: previousGuests, kind: "update" }, { event: next, guests: attendees, kind: "invite" }]
		: [
			{ event, guests: existing.mailboxId ? guestChange.added : attendees, kind: "invite" },
			{ event, guests: existing.mailboxId && !looksSameToGuests(existing, event) ? guestChange.kept : [], kind: "update" },
			{ event: { ...existing, updatedAt: now }, guests: existing.mailboxId && wasAhead ? guestChange.removed : [], kind: "cancel" },
		];
	const toMail = mails.flatMap((mail) => mail.guests);
	const sender = toMail.length ? await findInvitationSender(env, user, { mailboxId: invitesFrom, from: input.from, fallback: !key }) : null;
	const failed = sender ? (await Promise.all(mails.map((mail) => sendInvitations(env, { ...mail, sender })))).flat() : toMail;
	return NextResponse.json({ ok: true, undelivered: [...new Set([...invalid, ...failed])] });
}

export async function DELETE(request: Request, { params }: CalendarEventRouteParams) {
	const env = getEnv();
	const { user, key, error } = await authorizeCalendarRequest(env, request, "calendar:write");
	if (error) return error;
	const { eventId } = await params;
	const occurrence = parseCalendarOccurrenceId(eventId);
	const input = await request.json().catch(() => ({})) as CalendarEventInput;
	const effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : occurrence?.startsAt;
	if (effectiveFrom && Number.isNaN(effectiveFrom.getTime())) return NextResponse.json({ error: "Invalid repeat start" }, { status: 400 });
	const db = getDb(env);
	const [existing] = await db.select().from(calendarEvents).where(and(eq(calendarEvents.id, occurrence?.seriesId ?? eventId), eq(calendarEvents.userId, user.id))).limit(1);
	if (!existing) return NextResponse.json({ error: "Event not found" }, { status: 404 });
	if (occurrence && (existing.repeat === "none" || occurrence.startsAt < existing.startsAt || (existing.repeatUntil && occurrence.startsAt >= existing.repeatUntil))) return NextResponse.json({ error: "Occurrence not found" }, { status: 404 });
	const now = new Date();
	const shortened = existing.repeat !== "none" && effectiveFrom && effectiveFrom > existing.startsAt ? { ...existing, repeatUntil: effectiveFrom, updatedAt: now } : null;
	if (shortened) await db.update(calendarEvents).set({ repeatUntil: shortened.repeatUntil, updatedAt: now }).where(eq(calendarEvents.id, existing.id));
	else {
		// Of two requests at once only the one that removed the event tells the guests.
		const removed = await db.delete(calendarEvents).where(eq(calendarEvents.id, existing.id)).returning({ id: calendarEvents.id });
		if (!removed.length) return NextResponse.json({ error: "Event not found" }, { status: 404 });
	}

	const guests = storedGuests(existing);
	// Guests only hear about dates still ahead. A key without the send permission deletes quietly, as before.
	if (!guests.length || !existing.mailboxId || !nextOccurrence(existing, now) || !calendarKeyCanSendInvitations(key, existing.mailboxId)) return NextResponse.json({ ok: true, undelivered: [] });
	const sender = await findInvitationSender(env, user, { mailboxId: existing.mailboxId, from: input.from, fallback: !key });
	const event = shortened && nextOccurrence(shortened, now) ? shortened : null;
	const undelivered = sender ? await sendInvitations(env, { event: event ?? { ...existing, updatedAt: now }, sender, guests, kind: event ? "update" : "cancel" }) : guests;
	return NextResponse.json({ ok: true, undelivered });
}
