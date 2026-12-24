export interface NewMessageNotification {
	from: string;
	fromName: string | null;
	mailboxId: string;
	messageId: string;
	subject: string | null;
	/** A short preview of the body, for phone notifications that show one. */
	snippet?: string | null;
	type: "new_message";
}

export interface AgentDraftNotification {
	mailboxId: string;
	draftId: string;
	type: "agent_draft";
}

/** A calendar event whose reminder is due; `eventId` names the occurrence. */
export interface CalendarReminderNotification {
	type: "calendar_reminder";
	eventId: string;
	title: string;
	startsAt: string;
	timeZone: string;
	location: string;
	/** Where the notification opens: a path of this app. */
	url: string;
	/** The time and place as text, for channels that cannot format it themselves. */
	summary: string;
}

export interface MailboxRevisionRow {
	mailbox_id: string;
	revision: number;
	permission: string;
}

export interface RevisionPing {
	type: "ping";
	revision: string | null;
}

export interface RevisionNotification {
	type: "revision";
	revision: string;
	changed: boolean;
}

export interface RealtimeNotificationRequest {
	userIds: string[];
	payload: NewMessageNotification | AgentDraftNotification | CalendarReminderNotification;
}
