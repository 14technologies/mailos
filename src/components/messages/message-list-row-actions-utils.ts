import type { TranslationKey } from "@/lib/i18n/types";
import { authFetch } from "@/lib/auth/client";
import { formatScheduledSend } from "@/components/compose/schedule-send-utils";
import type { MessageCountsDelta } from "@/hooks/types";
import { dateFromZonedFields, formatUserDateTimeLocal, getUserTimeZone, parseUserDateTimeLocal, zonedDateFields } from "@/lib/time/utils";

export type SnoozePreset = {
	labelKey: TranslationKey;
	value: string;
	/** Day and time as shown on the button, for example "Mon, Dec 28, 8:00 AM". */
	time: string;
};

export function formatSnoozeDateTime(date: Date): string {
	return formatUserDateTimeLocal(date);
}

export function getSnoozePresets(now = new Date()): SnoozePreset[] {
	const zone = getUserTimeZone();
	const today = zonedDateFields(now, zone);
	const morningIn = (days: number) => {
		const fields = new Date(today);
		fields.setUTCDate(fields.getUTCDate() + days);
		fields.setUTCHours(8, 0, 0, 0);
		return dateFromZonedFields(fields, zone);
	};
	const later = new Date(now.getTime() + 3 * 60 * 60 * 1000);
	const sameDay = zonedDateFields(later, zone).getUTCDate() === today.getUTCDate();
	// The next Monday; on a Sunday that is tomorrow, so next week is the Monday after it.
	const untilMonday = (8 - today.getUTCDay()) % 7 || 7;
	const preset = (labelKey: TranslationKey, date: Date): SnoozePreset => ({ labelKey, value: formatSnoozeDateTime(date), time: formatScheduledSend(date) });

	return [
		preset(sameDay ? "schedule.laterToday" : "schedule.in3Hours", later),
		preset("snooze.tomorrow", morningIn(1)),
		preset("snooze.nextWeek", morningIn(untilMonday === 1 ? 8 : untilMonday)),
	];
}

export async function snoozeMessage(messageId: string, snoozedUntil: string) {
	const parsed = parseUserDateTimeLocal(snoozedUntil);
	if (!parsed) throw new Error("Choose a valid snooze time");
	const response = await authFetch(`/api/messages/${messageId}/snooze`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ snoozedUntil: parsed.toISOString() }),
	});
	if (!response.ok) throw new Error("Unable to snooze message");
	window.dispatchEvent(new Event("mailos:messages-changed"));
}

export function isMessageSnoozed(snoozedUntil?: string | null): boolean {
	return !!snoozedUntil && new Date(snoozedUntil) > new Date();
}

export async function unsnoozeMessage(messageId: string) {
	const response = await authFetch(`/api/messages/${messageId}/snooze`, { method: "DELETE" });
	if (!response.ok) throw new Error("Unable to unsnooze message");
	window.dispatchEvent(new Event("mailos:messages-changed"));
}

export async function toggleMessageStar(messageId: string) {
	const response = await authFetch(`/api/messages/${messageId}/star`, { method: "POST" });
	if (!response.ok) throw new Error("Unable to update message star");
	const result = (await response.json()) as { starred: boolean };
	window.dispatchEvent(new Event("mailos:message-counts-changed"));
	return result;
}

export function dispatchMessageCountsDelta(detail: MessageCountsDelta) {
	window.dispatchEvent(new CustomEvent<MessageCountsDelta>("mailos:message-counts-delta", { detail }));
}
