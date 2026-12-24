import { getDb } from "@/db";
import type { calendarEvents } from "@/db/schema";
import type { SessionUser } from "@/lib/auth/types";
import { getEmailAddress } from "@/lib/email/address";
import { sendEmail } from "@/lib/email/send";
import { hasMailboxPermission, listAccessibleMailboxes } from "@/lib/mailboxes/access";
import { getMailboxDomainAddresses } from "@/lib/mailboxes/domain-addresses";
import { normalizeTimeZone, zonedDateFields } from "@/lib/time/utils";
import { CALENDAR_FILE_NAME, createCalendarInvitation, hasOccurrenceAt, nextOccurrence } from "./ics";
import { normalizeCalendarRepeatDays, parseCalendarRepeatDays } from "./recurrence";

type EventRow = typeof calendarEvents.$inferSelect;

export type InvitationKind = "invite" | "update" | "cancel";
export type InvitationSender = { userId: string; mailboxId: string; address: string; name: string };

/** Guests one event may have; each one gets their own email. */
export const MAX_EVENT_GUESTS = 50;
const SEND_CONCURRENCY = 5;
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const guestKey = (address: string) => address.toLowerCase();

/** A plain address without characters that could break out of a header or a calendar line. */
export function isGuestAddress(value: string): boolean {
	return value.length <= 254 && /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"/]+\.[^\s@<>()[\]\\,;:"/.]+$/.test(value);
}

/** Guest addresses from untrusted input, without duplicates; what is not an address comes back separately. */
export function parseGuests(value: unknown): { guests: string[]; invalid: string[] } {
	const guests = new Map<string, string>();
	const invalid: string[] = [];
	for (const entry of Array.isArray(value) ? value : []) {
		if (typeof entry !== "string" || !entry.trim()) continue;
		const address = getEmailAddress(entry);
		if (!isGuestAddress(address)) invalid.push(entry.trim().slice(0, 100));
		else if (!guests.has(guestKey(address))) guests.set(guestKey(address), address);
	}
	return { guests: [...guests.values()], invalid };
}

export function storedGuests(event: Pick<EventRow, "attendees">): string[] {
	try { return parseGuests(JSON.parse(event.attendees)).guests; } catch { return []; }
}

export function compareGuests(before: string[], after: string[]): { added: string[]; kept: string[]; removed: string[] } {
	const old = new Set(before.map(guestKey));
	const next = new Set(after.map(guestKey));
	return {
		added: after.filter((guest) => !old.has(guestKey(guest))),
		kept: after.filter((guest) => old.has(guestKey(guest))),
		removed: before.filter((guest) => !next.has(guestKey(guest))),
	};
}

/** Whether a guest's calendar would look the same after the edit, so a new color or reminder sends no mail. */
export function looksSameToGuests(before: EventRow, after: EventRow): boolean {
	const duration = (event: EventRow) => event.endsAt.getTime() - event.startsAt.getTime();
	const days = (event: EventRow) => normalizeCalendarRepeatDays(parseCalendarRepeatDays(event.repeatDays)).join();
	// Without a stored day the series repeats on the day it starts; the editor writes that day down.
	const monthDay = (event: EventRow) => event.repeatAnchorDay ?? zonedDateFields(event.startsAt, normalizeTimeZone(event.timeZone)).getUTCDate();
	return before.title === after.title
		&& before.description === after.description
		&& before.location === after.location
		&& before.repeat === after.repeat
		&& duration(before) === duration(after)
		&& (before.repeatUntil?.getTime() ?? 0) === (after.repeatUntil?.getTime() ?? 0)
		&& (after.repeat === "none"
			? before.startsAt.getTime() === after.startsAt.getTime()
			// A repeating event is saved from its next occurrence on, so its first date may move without a change.
			: normalizeTimeZone(before.timeZone) === normalizeTimeZone(after.timeZone) && hasOccurrenceAt(before, after.startsAt))
		&& (after.repeat !== "weekdays" || days(before) === days(after))
		&& (after.repeat !== "monthly" || monthDay(before) === monthDay(after));
}

/**
 * The mailbox invitations go out from. The requested address is used when it belongs to that mailbox. With
 * `fallback`, a mailbox that is missing or no longer usable is replaced by the user's own main mailbox.
 */
export async function findInvitationSender(
	env: CloudflareEnv,
	user: Pick<SessionUser, "id" | "email" | "role" | "name">,
	options: { mailboxId?: string | null; from?: string | null; fallback?: boolean },
): Promise<InvitationSender | null> {
	const db = getDb(env);
	const usable = (await listAccessibleMailboxes(db, user)).filter((mailbox) => hasMailboxPermission(mailbox.permission, "send_on_behalf"));
	const mailbox = usable.find((item) => item.id === options.mailboxId)
		?? (options.fallback ? usable.find((item) => item.isPrimary) ?? usable.find((item) => item.userId === user.id) ?? usable[0] : undefined);
	if (!mailbox) return null;
	const main = `${mailbox.localPart}@${mailbox.hostname}`.toLowerCase();
	const requested = options.from ? getEmailAddress(options.from).toLowerCase() : "";
	const address = requested && requested !== main && (await getMailboxDomainAddresses(db, mailbox)).includes(requested) ? requested : main;
	return { userId: user.id, mailboxId: mailbox.id, address, name: user.name };
}

export function formatEventWhen(event: Pick<EventRow, "startsAt" | "endsAt" | "timeZone">, timeZoneOverride?: string): string {
	const timeZone = normalizeTimeZone(timeZoneOverride ?? event.timeZone);
	const format = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone });
	// Newer engines put a narrow space before AM and PM, which some mail apps show as a box.
	return `${format.formatRange(event.startsAt, event.endsAt).replace(/[\u2009\u202f]/g, " ")} (${timeZone.replaceAll("_", " ")})`;
}

function repeatText(event: EventRow): string | null {
	if (event.repeat === "none") return null;
	const rule = event.repeat === "daily" ? "Every day"
		: event.repeat === "weekly" ? "Every week"
		: event.repeat === "monthly" ? "Every month"
		: `Every ${parseCalendarRepeatDays(event.repeatDays).map((day) => WEEKDAY_NAMES[day]).join(", ")}`;
	if (!event.repeatUntil) return rule;
	const last = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: normalizeTimeZone(event.timeZone) }).format(new Date(event.repeatUntil.getTime() - 1000));
	return `${rule}, until ${last}`;
}

const SUBJECTS: Record<InvitationKind, string> = { invite: "Invitation", update: "Updated invitation", cancel: "Cancelled" };
const OPENINGS: Record<InvitationKind, string> = { invite: "You are invited to this event.", update: "This event has changed.", cancel: "This event is cancelled." };

export function buildInvitationText(event: EventRow, sender: Pick<InvitationSender, "address" | "name">, kind: InvitationKind, now = new Date()): string {
	const next = nextOccurrence(event, now) ?? event;
	const repeat = repeatText(event);
	return [
		OPENINGS[kind],
		[
			`What: ${event.title}`,
			`When: ${formatEventWhen({ ...next, timeZone: event.timeZone })}`,
			repeat && `Repeats: ${repeat}`,
			event.location && `Where: ${event.location}`,
			`Organizer: ${sender.name ? `${sender.name} (${sender.address})` : sender.address}`,
		].filter(Boolean).join("\n"),
		kind !== "cancel" && event.description,
		kind === "cancel" ? "Open the attached file to remove it from your calendar." : "Open the attached file to add it to your calendar.",
	].filter(Boolean).join("\n\n");
}

/** Runs a few sends at a time and returns the addresses whose send failed; one bad address never stops the rest. */
export async function sendToEach(addresses: string[], send: (address: string) => Promise<unknown>): Promise<string[]> {
	const failed: string[] = [];
	for (let index = 0; index < addresses.length; index += SEND_CONCURRENCY) {
		const batch = addresses.slice(index, index + SEND_CONCURRENCY);
		const results = await Promise.allSettled(batch.map(async (address) => send(address)));
		results.forEach((result, position) => {
			if (result.status === "fulfilled") return;
			console.warn("A calendar email could not be sent", result.reason instanceof Error ? result.reason.message : "unknown error");
			failed.push(batch[position]);
		});
	}
	return failed;
}

/**
 * Emails each guest their own invitation, update or cancellation with a calendar file, through the normal
 * send path (limits, Sent folder and audit log). Returns the addresses that could not be mailed.
 */
export async function sendInvitations(env: CloudflareEnv, input: { event: EventRow; sender: InvitationSender; guests: string[]; kind: InvitationKind }): Promise<string[]> {
	const { event, sender, kind } = input;
	if (!input.guests.length) return [];
	const method = kind === "cancel" ? "CANCEL" as const : "REQUEST" as const;
	const text = buildInvitationText(event, sender, kind);
	return sendToEach(input.guests, (guest) => sendEmail(env, {
		userId: sender.userId,
		mailboxId: sender.mailboxId,
		from: sender.address,
		to: guest,
		subject: `${SUBJECTS[kind]}: ${event.title.replace(/\s+/g, " ").slice(0, 300)}`,
		text,
		attachments: [{
			filename: CALENDAR_FILE_NAME,
			type: `text/calendar; charset=utf-8; method=${method}`,
			content: createCalendarInvitation({ event, method, organizer: sender, attendee: guest }),
		}],
	}));
}
