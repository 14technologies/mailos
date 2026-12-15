import type { CampaignDesign } from "./design";
import type { CampaignSchedule } from "./schedule";

export type CampaignStatus = "draft" | "running" | "paused" | "completed" | "cancelled";
export type CampaignRecipientStatus = "pending" | "queued" | "sent" | "failed" | "skipped" | "unsubscribed";

/** Stored as JSON in campaigns.settings. */
export type CampaignSettings = {
	schedule: CampaignSchedule;
	/** Spreadsheet columns: the address (required), a name, and optional per-row subject and body. */
	columns: { email: string; name: string | null; subject: string | null; body: string | null };
	trackOpens: boolean;
	/** Adds a one-click unsubscribe header and link. Strongly recommended; Gmail and Yahoo expect it for bulk mail. */
	unsubscribeLink: boolean;
	/** Pause the campaign after this many failures in a row (0 = never). */
	stopAfterFailures: number;
	/** Plain or designed (logo, heading, button) email. */
	design: CampaignDesign;
	/** Origin used for unsubscribe links, taken from the address the campaign was created at. */
	publicOrigin: string | null;
};

export type CampaignSummary = {
	id: string;
	name: string;
	status: CampaignStatus;
	mailboxId: string;
	fromAddress: string;
	subjectTemplate: string;
	bodyTemplate: string;
	settings: CampaignSettings;
	total: number;
	sent: number;
	failed: number;
	skipped: number;
	queued: number;
	pending: number;
	unsubscribed: number;
	nextSendAt: string | null;
	pauseReason: string | null;
	createdAt: string;
	startedAt: string | null;
	finishedAt: string | null;
};

export type CampaignRecipientView = {
	id: string;
	position: number;
	email: string;
	name: string | null;
	status: CampaignRecipientStatus;
	error: string | null;
	scheduledFor: string | null;
	sentAt: string | null;
	messageId: string | null;
};

export type CampaignInputRow = Record<string, string>;

export type CreateCampaignInput = {
	name: string;
	mailboxId: string;
	fromAddress: string;
	subjectTemplate: string;
	bodyTemplate: string;
	settings: Omit<CampaignSettings, "publicOrigin" | "design"> & { design?: CampaignDesign };
	rows: CampaignInputRow[];
};
