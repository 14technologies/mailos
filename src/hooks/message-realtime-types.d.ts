export interface NewMessageEvent {
	from: string;
	fromName: string | null;
	mailboxId: string;
	messageId: string;
	subject: string | null;
	type: "new_message";
}

/** A calendar event whose reminder is due; `eventId` names the occurrence. */
export interface CalendarReminderEvent {
	type: "calendar_reminder";
	eventId: string;
	title: string;
	startsAt: string;
	location: string;
	url: string;
}

export interface MessageRealtimeState {
	dismissNotification: () => void;
	notification: NewMessageEvent | null;
	reminders: CalendarReminderEvent[];
	dismissReminder: (eventId: string) => void;
}

export type RealtimeChannelMessage =
	| { type: "status"; connected: boolean }
	| { type: "status_request" }
	| { type: "notification"; payload: string }
	| { type: "refresh" };
