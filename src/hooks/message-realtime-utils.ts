import type { CalendarReminderEvent, NewMessageEvent } from "./message-realtime-types";
import { hasActivePushSubscription } from "@/lib/push/client";
import { formatUserDate } from "@/lib/time/utils";

export const REALTIME_FALLBACK_INTERVAL_MS = 60_000;
export const REALTIME_HEARTBEAT_INTERVAL_MS = 25_000;
export const REALTIME_REVISION_INTERVAL_MS = 60_000;
export const REALTIME_HIDDEN_REVISION_INTERVAL_MS = 120_000;
export const REALTIME_RECONNECT_MAX_MS = 30_000;
const BROWSER_NOTIFICATIONS_ENABLED_KEY = "mailos:browser-notifications-enabled";

export function areBrowserNotificationsEnabled(): boolean {
	try {
		return window.localStorage.getItem(BROWSER_NOTIFICATIONS_ENABLED_KEY) !== "false";
	} catch {
		return true;
	}
}

export function setBrowserNotificationsEnabled(enabled: boolean): void {
	window.localStorage.setItem(BROWSER_NOTIFICATIONS_ENABLED_KEY, String(enabled));
}

export function getRealtimeWebSocketUrl(): string {
	const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
	return `${protocol}//${window.location.host}/api/realtime`;
}

export function getReconnectDelay(attempt: number): number {
	// Jitter across clients so an outage does not cause a simultaneous reconnection storm.
	const ceiling = Math.min(1_000 * 2 ** attempt, REALTIME_RECONNECT_MAX_MS);
	return Math.round(ceiling * (0.5 + Math.random() * 0.5));
}

export function parseNewMessageEvent(value: string): NewMessageEvent | null {
	try {
		const payload = JSON.parse(value) as Partial<NewMessageEvent>;
		if (
			payload.type !== "new_message" ||
			typeof payload.messageId !== "string" ||
			typeof payload.mailboxId !== "string" ||
			typeof payload.from !== "string"
		) {
			return null;
		}

		return {
			type: "new_message",
			messageId: payload.messageId,
			mailboxId: payload.mailboxId,
			from: payload.from,
			fromName: typeof payload.fromName === "string" ? payload.fromName : null,
			subject: typeof payload.subject === "string" ? payload.subject : null,
		};
	} catch {
		return null;
	}
}

export function parseCalendarReminderEvent(value: string): CalendarReminderEvent | null {
	try {
		const payload = JSON.parse(value) as Partial<CalendarReminderEvent>;
		if (
			payload.type !== "calendar_reminder" ||
			typeof payload.eventId !== "string" ||
			typeof payload.title !== "string" ||
			typeof payload.startsAt !== "string" ||
			Number.isNaN(Date.parse(payload.startsAt))
		) {
			return null;
		}
		return {
			type: "calendar_reminder",
			eventId: payload.eventId,
			title: payload.title,
			startsAt: payload.startsAt,
			location: typeof payload.location === "string" ? payload.location : "",
			// Only a path of this app, never another address.
			url: typeof payload.url === "string" && /^\/(?!\/)/.test(payload.url) ? payload.url : "/calendar",
		};
	} catch {
		return null;
	}
}

/** A desktop alert while the tab is hidden, unless this browser already gets Web Push. */
async function showBrowserNotification(title: string, body: string, tag: string, url: string): Promise<void> {
	if (
		typeof Notification === "undefined" ||
		Notification.permission !== "granted" ||
		!areBrowserNotificationsEnabled() ||
		document.visibilityState === "visible"
	) {
		return;
	}
	if (await hasActivePushSubscription().catch(() => false)) return;

	try {
		const notification = new Notification(title, { body, icon: "/icon-96.png", tag });
		notification.onclick = () => {
			window.focus();
			window.location.assign(url);
			notification.close();
		};
	} catch {
		// The popup inside the app still shows it.
	}
}

export function showBrowserNewMessageNotification(event: NewMessageEvent): Promise<void> {
	return showBrowserNotification(event.subject || "New email", `From ${event.fromName ?? event.from}`, event.messageId, `/inbox/${event.messageId}`);
}

export function showBrowserCalendarReminder(event: CalendarReminderEvent): Promise<void> {
	const time = formatUserDate(event.startsAt, { weekday: "short", hour: "numeric", minute: "2-digit" });
	return showBrowserNotification(event.title, event.location ? `${time} · ${event.location}` : time, `calendar:${event.eventId}`, event.url);
}
