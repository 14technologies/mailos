import { NextResponse } from "next/server";
import { availableBookingSlots } from "@/lib/booking/availability";
import { getEnv } from "@/lib/cloudflare";
import { createBookedCalendarEvents } from "@/lib/booking/create";
import { allowBookingAttempt, findBookingSenders, getBookingAllowance, sendBookingConfirmations, sendHostNotices } from "@/lib/booking/notify";
import { isGuestAddress } from "@/lib/calendar/invitations";
import { isValidTimeZone } from "@/lib/time/utils";
import type { PublicBookingRouteContext, PublicBookingSubmission } from "./types";
import { loadPublicBookingEvent, parseBookingGuestEmails } from "./utils";

export async function GET(request: Request, { params }: PublicBookingRouteContext) {
	const { eventId } = await params;
	const found = await loadPublicBookingEvent(eventId, new URL(request.url).searchParams.get("username"));
	if (!found) return NextResponse.json({ error: "Booking event not found" }, { status: 404 });
	const slots = await availableBookingSlots(getEnv(), found.event, 60);
	return NextResponse.json({ event: found.event, hostName: found.hostName, slots });
}

export async function POST(request: Request, { params }: PublicBookingRouteContext) {
	const env = getEnv();
	if (!(await allowBookingAttempt(env, request))) return NextResponse.json({ error: "Too many attempts. Wait a minute and try again." }, { status: 429 });
	const { eventId } = await params;
	const found = await loadPublicBookingEvent(eventId, new URL(request.url).searchParams.get("username"));
	if (!found) return NextResponse.json({ error: "Booking event not found" }, { status: 404 });
	const body = await request.json().catch(() => null) as PublicBookingSubmission | null;
	const name = typeof body?.name === "string" ? body.name.trim() : "";
	const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
	// The name goes into calendar titles and emails to other guests; a link there would make the host send spam.
	if (/:\/\/|www\.|\w\.\w{2,}\//i.test(name)) return NextResponse.json({ error: "Enter your name without a link." }, { status: 400 });
	if (!name || name.length > 120 || !isGuestAddress(email) || typeof body?.startsAt !== "string") return NextResponse.json({ error: "Enter your name, email, and a time." }, { status: 400 });
	const guestEmails = parseBookingGuestEmails(body?.guestEmails, email);
	const notes = typeof body?.notes === "string" ? body.notes.trim() : "";
	if (!guestEmails || notes.length > 2000 || (body?.notes !== undefined && typeof body.notes !== "string")) return NextResponse.json({ error: "Check the guest emails and meeting notes." }, { status: 400 });
	const allowance = await getBookingAllowance(env, found.event.userId, email, guestEmails);
	if (!allowance.allowed) return NextResponse.json({ error: "This email address already has several bookings today. Try again tomorrow." }, { status: 429 });
	const slots = await availableBookingSlots(env, found.event, 60);
	const slot = slots.find((item) => item.startsAt === body.startsAt);
	if (!slot) return NextResponse.json({ error: "That time is no longer available." }, { status: 409 });
	const hosts = await findBookingSenders(env, found.event.hostIds);
	const sender = hosts.find((host) => host.sender)?.sender ?? null;
	// The event only keeps who is really mailed, or cancelling it would still write to an address past its limit.
	const eventIds = await createBookedCalendarEvents(env, found.event, name, email, slot.startsAt, slot.endsAt, allowance.guests, notes, allowance.mail ? sender : null);
	if (!eventIds) return NextResponse.json({ error: "That time is no longer available." }, { status: 409 });

	// The booking stands from here on, whatever happens to the emails.
	const booking = {
		event: found.event, eventId: eventIds.get(sender?.userId ?? found.event.userId)!, hosts, sender, bookerName: name, bookerEmail: email, guestEmails, notes,
		startsAt: new Date(slot.startsAt), endsAt: new Date(slot.endsAt),
		timeZone: typeof body.timeZone === "string" && isValidTimeZone(body.timeZone) ? body.timeZone : found.event.timeZone,
	};
	const [confirmation] = await Promise.allSettled([
		allowance.mail ? sendBookingConfirmations(env, { ...booking, guestEmails: allowance.guests }) : false,
		sendHostNotices(env, booking),
	]);
	return NextResponse.json({ booked: true, startsAt: slot.startsAt, endsAt: slot.endsAt, confirmationSent: confirmation.status === "fulfilled" && confirmation.value });
}
