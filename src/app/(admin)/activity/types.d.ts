export type ActivityMetadata = {
	ipAddress?: string;
	city?: string | null;
	country?: string | null;
	device?: string;
	platform?: string;
	userAgent?: string;
	/** Mail actions only. */
	to?: string;
	bulkAction?: string;
	status?: string;
	permanent?: boolean;
	classification?: string;
};

export type ActivityFilter = "sign-ins" | "security" | "sent" | "mail" | "all";

export type ActivityLog = {
	id: string;
	action: string;
	metadata: string | null;
	createdAt: string;
	actorEmail: string | null;
	targetEmail: string | null;
	mailboxLocalPart: string | null;
	mailboxHostname: string | null;
};
