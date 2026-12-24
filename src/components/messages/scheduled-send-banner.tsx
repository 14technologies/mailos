"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { useCompose } from "@/components/compose/compose-context";
import { HELD_NOTICE_MS } from "@/components/compose/send-notice-utils";
import { authFetch } from "@/lib/auth/client";
import { clearMessageDetailCache } from "@/lib/messages/detail-cache";
import { ScheduledSendReschedule } from "./scheduled-send-reschedule";
import { formatScheduledSendTime } from "./scheduled-send-utils";

const actionClass = "min-h-11 shrink-0 font-medium text-blue-600 hover:underline disabled:opacity-50 md:min-h-0";

/** Shown above a scheduled message; sending now skips the wait, rescheduling moves the
 * send time, editing or cancelling returns it to Drafts. */
export function ScheduledSendBanner({ messageId, scheduledAt, heldForLimit = false, onRescheduled }: { messageId: string; scheduledAt: string; heldForLimit?: boolean; onRescheduled?: (scheduledAt: string, heldForLimit: boolean) => void }) {
	const { t } = useLanguage();
	const router = useRouter();
	const { openDraftComposer, showNotice } = useCompose();
	const [cancelling, setCancelling] = useState(false);
	const [rescheduling, setRescheduling] = useState(false);
	const [sending, setSending] = useState(false);
	const busy = cancelling || rescheduling || sending;

	async function sendNow() {
		setSending(true);
		try {
			const response = await authFetch(`/api/messages/${messageId}/send-now`, { method: "POST" });
			const result = await response.json().catch(() => ({})) as { held?: boolean; scheduledAt?: string };
			// 409: the queue is already sending it.
			if (!response.ok && response.status !== 409) throw new Error("Unable to send");
			clearMessageDetailCache();
			window.dispatchEvent(new Event("mailos:messages-changed"));
			if (result.held && result.scheduledAt) {
				onRescheduled?.(result.scheduledAt, true);
				showNotice(t("schedule.limitHeld"), { tone: "info", durationMs: HELD_NOTICE_MS });
			} else {
				showNotice(t(response.ok ? "compose.sent" : "compose.sendingSubject"));
				router.push(response.ok ? `/sent/${messageId}` : "/scheduled");
			}
		} catch {
			showNotice(t("compose.error.sendFailed"), { tone: "error" });
		} finally {
			setSending(false);
		}
	}

	async function cancelSend(edit: boolean) {
		setCancelling(true);
		try {
			const response = await authFetch(`/api/messages/${messageId}/cancel-schedule`, { method: "POST" });
			if (!response.ok) throw new Error("Unable to cancel");
			clearMessageDetailCache();
			window.dispatchEvent(new Event("mailos:messages-changed"));
			router.push("/drafts");
			if (edit) openDraftComposer(messageId);
		} catch {
			window.alert(t("schedule.cancelFailed"));
			setCancelling(false);
		}
	}

	async function reschedule(date: Date) {
		setRescheduling(true);
		try {
			const response = await authFetch(`/api/messages/${messageId}/reschedule`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ scheduledAt: date.toISOString() }),
			});
			if (!response.ok) throw new Error("Unable to reschedule");
			clearMessageDetailCache();
			window.dispatchEvent(new Event("mailos:messages-changed"));
			onRescheduled?.(date.toISOString(), false);
		} catch {
			window.alert(t("schedule.rescheduleFailed"));
		} finally {
			setRescheduling(false);
		}
	}

	return (
		<div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-neutral-100 px-4 py-3 text-sm text-neutral-600 sm:mx-6">
			<CalendarClock className="h-5 w-5 shrink-0 text-neutral-500" />
			<span className="min-w-0 flex-1 basis-56">
				{heldForLimit && <span className="block font-medium text-neutral-800">{t("schedule.limitHeld")}</span>}
				{t("schedule.sendScheduledFor", { when: formatScheduledSendTime(scheduledAt, t) })}
			</span>
			<button type="button" onClick={() => void sendNow()} disabled={busy} className={actionClass}>
				{t("compose.sendNow")}
			</button>
			<ScheduledSendReschedule scheduledAt={scheduledAt} disabled={busy} onPick={(date) => void reschedule(date)} />
			<button
				type="button"
				onClick={() => void cancelSend(true)}
				disabled={busy}
				className={actionClass}
			>
				{t("agent.activity.editDraft")}
			</button>
			<button
				type="button"
				onClick={() => void cancelSend(false)}
				disabled={busy}
				className={actionClass}
			>
				{t("schedule.cancelSend")}
			</button>
		</div>
	);
}
