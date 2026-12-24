"use client";

import Link from "next/link";
import { Bell, X } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { formatUserDate } from "@/lib/time/utils";
import type { CalendarReminderEvent } from "@/hooks/message-realtime-types";

/** Reminders for events about to start, below the new-mail popup so neither hides the other. */
export function CalendarReminderPopups({ reminders, onDismiss }: { reminders: CalendarReminderEvent[]; onDismiss: (eventId: string) => void }) {
	const { t } = useLanguage();
	return (
		<div className="fixed right-5 top-28 z-[100] flex w-[min(380px,calc(100vw-40px))] flex-col gap-2">
			{reminders.map((reminder) => {
				const time = formatUserDate(reminder.startsAt, { weekday: "short", hour: "numeric", minute: "2-digit" });
				return (
					<div key={reminder.eventId} className="flex items-start gap-3 rounded-xl bg-white p-4 shadow-xl">
						<div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700">
							<Bell aria-hidden="true" className="h-5 w-5" />
						</div>
						<Link href={reminder.url} onClick={() => onDismiss(reminder.eventId)} className="min-w-0 flex-1">
							<p className="truncate text-sm font-semibold text-neutral-900">{reminder.title}</p>
							<p className="mt-0.5 text-sm text-neutral-800">
								{Date.parse(reminder.startsAt) <= Date.now() ? t("calendar.reminderNow") : t("calendar.reminderStarts", { time })}
							</p>
							{reminder.location && <p className="mt-1 truncate text-xs text-neutral-500">{reminder.location}</p>}
						</Link>
						<button type="button" onClick={() => onDismiss(reminder.eventId)} aria-label={t("notification.dismiss")}
							className="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100 hover:text-neutral-700">
							<X aria-hidden="true" className="h-4 w-4" />
						</button>
					</div>
				);
			})}
		</div>
	);
}
