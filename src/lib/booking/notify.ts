import { and, eq, gt, inArray, like } from "drizzle-orm";
import { getDb } from "@/db";
import { calendarEvents, users } from "@/db/schema";
import { getClientIp } from "@/lib/auth/client-ip";
import { CALENDAR_FILE_NAME, createCalendarInvitation } from "@/lib/calendar/ics";
import { findInvitationSender, formatEventWhen, sendToEach, storedGuests, type InvitationSender } from "@/lib/calendar/invitations";
import { sendEmail } from "@/lib/email/send";
import type { BookingEventRecord } from "./types";

export type BookingHost = Pick<typeof users.$inferSelect, "id" | "email" | "name" | "role">;
export type BookingHostSender = { host: BookingHost; sender: InvitationSender | null };
export type NewBooking = {
	event: BookingEventRecord;
	/** The calendar row that carries the guests; its ID names the meeting in the calendar file. */
	eventId: string;
	hosts: BookingHostSender[];
	/** The host mailbox that writes to the booker and guests. */
	sender: InvitationSender | null;
	bookerName: string;
	bookerEmail: string;
	guestEmails: string[];
	notes: string;
	startsAt: Date;
	endsAt: Date;
	/** The time zone the booker chose times in. */
	timeZone: string;
};

/** Every booking starts its description with this, so the limits below can count them. */
export const BOOKED_BY = "Booked by ";
const DAY_MS = 86_400_000;
const MAX_PER_BOOKER = 5;
const MAX_PER_GUEST = 5;
const MAX_MAILED_BOOKINGS = 100;

/** Anyone can open a booking page, so each network address gets a small number of tries a minute. */
export async function allowBookingAttempt(env: CloudflareEnv, request: Request): Promise<boolean> {
	const limiter = env.DEVICE_LOGIN_RATE_LIMIT ?? env.LOGIN_RATE_LIMIT;
	if (!limiter) return true;
	try {
		return (await limiter.limit({ key: `booking:${getClientIp(request) ?? "unknown"}` })).success;
	} catch (error) {
		console.warn("Booking rate limiter unavailable", error);
		return true;
	}
}

/**
 * What the last day's bookings with this owner leave room for. Bookings send mail to addresses a stranger
 * typed in, so one address can only be used a few times a day and an owner only writes to so many bookers.
 */
export async function getBookingAllowance(env: CloudflareEnv, ownerId: string, bookerEmail: string, guestEmails: string[], now = new Date()): Promise<{ allowed: boolean; mail: boolean; guests: string[] }> {
	const recent = await getDb(env)
		.select({ attendees: calendarEvents.attendees })
		.from(calendarEvents)
		.where(and(eq(calendarEvents.userId, ownerId), gt(calendarEvents.createdAt, new Date(now.getTime() - DAY_MS)), like(calendarEvents.description, `${BOOKED_BY}%`)));
	const uses = new Map<string, number>();
	for (const row of recent) for (const address of storedGuests(row)) uses.set(address.toLowerCase(), (uses.get(address.toLowerCase()) ?? 0) + 1);
	return {
		allowed: (uses.get(bookerEmail) ?? 0) < MAX_PER_BOOKER,
		mail: recent.length < MAX_MAILED_BOOKINGS,
		guests: guestEmails.filter((guest) => (uses.get(guest) ?? 0) < MAX_PER_GUEST),
	};
}

/** Each host with the mailbox their booking mail uses. A host without one still gets booked. */
export async function findBookingSenders(env: CloudflareEnv, hostIds: string[]): Promise<BookingHostSender[]> {
	const rows = await getDb(env).select({ id: users.id, email: users.email, name: users.name, role: users.role }).from(users).where(inArray(users.id, hostIds));
	const hosts = hostIds.map((id) => rows.find((row) => row.id === id)).filter((host): host is BookingHost => !!host);
	return Promise.all(hosts.map(async (host) => ({
		host,
		sender: await findInvitationSender(env, host, { fallback: true }).catch((error) => {
			console.warn("A booking host's mailbox could not be read", error);
			return null;
		}),
	})));
}

function calendarRow(booking: NewBooking, sender: InvitationSender, title: string): typeof calendarEvents.$inferSelect {
	const now = new Date();
	return {
		id: booking.eventId, userId: sender.userId, mailboxId: sender.mailboxId, title, description: "", location: booking.event.location,
		attendees: "[]", color: booking.event.color, repeat: "none", repeatDays: "[]", repeatAnchorDay: null, repeatUntil: null, excludedOccurrences: "[]",
		timeZone: booking.event.timeZone, startsAt: booking.startsAt, endsAt: booking.endsAt, reminderMinutes: null, lastRemindedStart: null, createdAt: now, updatedAt: now,
	};
}

/**
 * Confirms a stored booking to the booker and guests, with a calendar file. Fixed wording only: the booker's
 * name and notes never reach other people, so the page cannot be used to write to them. Returns whether the
 * booker's own confirmation went out.
 */
export async function sendBookingConfirmations(env: CloudflareEnv, booking: NewBooking): Promise<boolean> {
	const { sender, event } = booking;
	if (!sender) return false;
	const hostNames = booking.hosts.map(({ host }) => host.name).filter(Boolean).join(", ") || sender.address;
	const title = `${event.name} with ${hostNames}`;
	const row = calendarRow(booking, sender, title);
	const failed = await sendToEach([booking.bookerEmail, ...booking.guestEmails], (address) => sendEmail(env, {
		userId: sender.userId,
		mailboxId: sender.mailboxId,
		from: sender.address,
		to: address,
		subject: `Confirmed: ${title.replace(/\s+/g, " ").slice(0, 300)}`,
		text: [
			"This meeting is booked.",
			[
				`What: ${title}`,
				`When: ${formatEventWhen(row, booking.timeZone)}`,
				event.location && `Where: ${event.location}`,
				address !== booking.bookerEmail && `Booked by: ${booking.bookerEmail}`,
			].filter(Boolean).join("\n"),
			"Open the attached file to add it to your calendar. To change or cancel the meeting, reply to this email.",
			"You receive this email because your address was entered on a booking page. If you do not know about it, you can ignore it.",
		].join("\n\n"),
		attachments: [{
			filename: CALENDAR_FILE_NAME,
			type: "text/calendar; charset=utf-8; method=REQUEST",
			content: createCalendarInvitation({ event: row, method: "REQUEST", organizer: sender, attendee: address }),
		}],
		skipContacts: true,
	}));
	return !failed.includes(booking.bookerEmail);
}

/** Tells every host about the new booking, from and to their own mailbox. */
export async function sendHostNotices(env: CloudflareEnv, booking: NewBooking): Promise<void> {
	await Promise.allSettled(booking.hosts.map(async ({ host, sender: own }) => {
		const sender = own ?? booking.sender;
		if (!sender) return;
		await sendEmail(env, {
			userId: sender.userId,
			mailboxId: sender.mailboxId,
			from: sender.address,
			to: own ? own.address : host.email,
			subject: `New booking: ${booking.event.name} with ${booking.bookerName}`.replace(/\s+/g, " ").slice(0, 300),
			text: [
				`${booking.bookerName} booked a meeting with you. It is in your calendar.`,
				[
					`What: ${booking.event.name}`,
					`When: ${formatEventWhen({ startsAt: booking.startsAt, endsAt: booking.endsAt, timeZone: booking.event.timeZone })}`,
					booking.event.location && `Where: ${booking.event.location}`,
					`Booked by: ${booking.bookerName} (${booking.bookerEmail})`,
					booking.guestEmails.length > 0 && `Guests: ${booking.guestEmails.join(", ")}`,
				].filter(Boolean).join("\n"),
				booking.notes && `Notes:\n${booking.notes}`,
			].filter(Boolean).join("\n\n"),
			skipContacts: true,
		});
	})).then((results) => {
		for (const result of results) if (result.status === "rejected") console.warn("A booking notice could not be sent", result.reason instanceof Error ? result.reason.message : "unknown error");
	});
}
