import { defaultTranslator, type Translator } from "@/lib/i18n/utils";
import { authFetch } from "@/lib/auth/client";
import { formatUserDate } from "@/lib/time/utils";
import type { TranslationKey } from "@/lib/i18n/types";
import type { ActivityFilter, ActivityLog, ActivityMetadata } from "./types";

export const ACTIVITY_FILTERS: { value: ActivityFilter; labelKey: TranslationKey }[] = [
	{ value: "sign-ins", labelKey: "activity.filter.signIns" },
	{ value: "security", labelKey: "activity.filter.security" },
	{ value: "sent", labelKey: "activity.filter.sent" },
	{ value: "mail", labelKey: "activity.filter.mail" },
	{ value: "all", labelKey: "activity.filter.all" },
];

const ACTION_LABELS: Record<string, TranslationKey> = {
	"auth.login": "activity.login",
	"auth.logout": "activity.logout",
	"auth.passkey_verified": "activity.passkeyLogin",
	"auth.device_login": "activity.appLogin",
	"auth.mfa_verified": "activity.mfaVerified",
	"auth.passkey_setup": "activity.passkeyAdded",
	"auth.passkey_added": "activity.passkeyAdded",
	"auth.passkey_removed": "activity.passkeyRemoved",
	"auth.passkey_renamed": "activity.passkeyRenamed",
	"auth.password_set": "activity.passwordSet",
	"auth.password_removed": "activity.passwordRemoved",
	"auth.password_reset": "activity.passwordReset",
	"auth.admin_password_reset": "activity.adminPasswordReset",
	"auth.recovery_started": "activity.recoveryStarted",
	"auth.recovery_completed": "activity.recoveryCompleted",
	"auth.admin_recovery_created": "activity.adminRecoveryCreated",
	"email.send": "activity.emailSent",
	"email.read": "activity.emailRead",
	"email.delete": "activity.emailMoved",
	"email.spam_feedback": "activity.emailSpam",
	"email.unsubscribe_and_trash": "activity.emailUnsubscribed",
};

export async function fetchActivity(show: ActivityFilter): Promise<ActivityLog[]> {
	const res = await authFetch(`/api/activity?show=${show}&limit=200`);
	const json = (await res.json()) as { activities?: ActivityLog[]; error?: string };
	if (!res.ok) throw new Error(json.error ?? "Failed to load activity");
	return json.activities ?? [];
}

export function formatActivityDate(value: string): string {
	return formatUserDate(value, {
		dateStyle: "medium",
		timeStyle: "short",
	});
}

export function getActivityLabel(log: Pick<ActivityLog, "action" | "metadata">, t: Translator = defaultTranslator): string {
	const metadata = getActivityMetadata(log);
	if (log.action === "email.delete" && metadata.permanent) return t("activity.emailDeleted");
	if (log.action === "email.delete" && (metadata.status === "trash" || metadata.bulkAction === "trash")) return t("activity.emailTrashed");
	if (log.action === "email.read" && metadata.bulkAction === "unread") return t("activity.emailUnread");
	if (log.action === "email.spam_feedback" && metadata.classification !== "spam") return t("activity.emailNotSpam");
	const key = ACTION_LABELS[log.action];
	return key ? t(key) : log.action;
}

/** What a non sign-in action was about: the mailbox, the account it changed and who the email went to. */
export function getActivityDetails(log: ActivityLog, t: Translator = defaultTranslator): string[] {
	const { to } = getActivityMetadata(log);
	return [
		log.mailboxLocalPart && log.mailboxHostname ? t("activity.mailbox", { address: `${log.mailboxLocalPart}@${log.mailboxHostname}` }) : "",
		log.targetEmail && log.targetEmail !== log.actorEmail ? t("activity.account", { address: log.targetEmail }) : "",
		to ? t("activity.to", { address: to }) : "",
	].filter(Boolean);
}

export function getActivityMetadata(log: Pick<ActivityLog, "metadata">): ActivityMetadata {
	if (!log.metadata) return {};
	try {
		return (JSON.parse(log.metadata) ?? {}) as ActivityMetadata;
	} catch {
		return {};
	}
}
