"use client";

import { useLanguage } from "@/components/language-provider";
import type { TranslationKey } from "@/lib/i18n/types";
import type { CampaignRecipientStatus, CampaignStatus, CampaignSummary } from "@/lib/campaigns/types";
import { cn } from "@/lib/utils";

export const CAMPAIGN_STATUS_KEYS: Record<CampaignStatus, TranslationKey> = {
	draft: "campaigns.status.draft",
	running: "campaigns.status.running",
	paused: "campaigns.status.paused",
	completed: "campaigns.status.completed",
	cancelled: "campaigns.status.cancelled",
};

const CAMPAIGN_STATUS_STYLE: Record<CampaignStatus, string> = {
	draft: "bg-neutral-100 text-neutral-700",
	running: "bg-teal-50 text-teal-800",
	paused: "bg-amber-50 text-amber-800",
	completed: "bg-green-50 text-green-800",
	cancelled: "bg-neutral-100 text-neutral-500",
};

export const RECIPIENT_STATUS_KEYS: Record<CampaignRecipientStatus, TranslationKey> = {
	pending: "campaigns.recipient.pending",
	queued: "campaigns.recipient.queued",
	sent: "campaigns.recipient.sent",
	failed: "campaigns.recipient.failed",
	skipped: "campaigns.recipient.skipped",
	unsubscribed: "campaigns.recipient.unsubscribed",
};

export const RECIPIENT_STATUS_STYLE: Record<CampaignRecipientStatus, string> = {
	pending: "bg-neutral-100 text-neutral-600",
	queued: "bg-blue-50 text-blue-700",
	sent: "bg-green-50 text-green-800",
	failed: "bg-red-50 text-red-700",
	skipped: "bg-amber-50 text-amber-800",
	unsubscribed: "bg-purple-50 text-purple-700",
};

export function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
	const { t } = useLanguage();
	return <span className={cn("inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium", CAMPAIGN_STATUS_STYLE[status])}>{t(CAMPAIGN_STATUS_KEYS[status])}</span>;
}

/** Sent and failed out of everything that will be attempted (skipped rows never count). */
export function campaignProgress(c: Pick<CampaignSummary, "total" | "sent" | "failed" | "skipped" | "unsubscribed">) {
	const attempted = Math.max(0, c.total - c.skipped - c.unsubscribed);
	const done = c.sent + c.failed;
	return { attempted, done, percent: attempted ? Math.min(100, Math.round((done / attempted) * 100)) : 0 };
}

export function CampaignProgressBar({ campaign, className }: { campaign: CampaignSummary; className?: string }) {
	const { percent, attempted } = campaignProgress(campaign);
	const sentWidth = attempted ? (campaign.sent / attempted) * 100 : 0;
	const failedWidth = attempted ? (campaign.failed / attempted) * 100 : 0;
	return (
		<div className={cn("flex h-2 w-full overflow-hidden rounded-full bg-neutral-100", className)} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
			<div className="h-full bg-teal-600 transition-[width]" style={{ width: `${sentWidth}%` }} />
			<div className="h-full bg-red-500 transition-[width]" style={{ width: `${failedWidth}%` }} />
		</div>
	);
}

export function formatDateTime(value: string | null, locale?: string): string {
	if (!value) return "";
	return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
