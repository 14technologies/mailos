"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Loader2, Megaphone, Plus } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { CampaignProgressBar, CampaignStatusBadge, campaignProgress, formatDateTime } from "@/components/campaigns/campaign-ui";
import { authFetch } from "@/lib/auth/client";
import { startVisiblePolling } from "@/lib/visible-polling";
import type { CampaignSummary } from "@/lib/campaigns/types";

export default function CampaignsPage() {
	const { t, locale } = useLanguage();
	const [campaigns, setCampaigns] = useState<CampaignSummary[] | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		const load = () => authFetch("/api/campaigns", { cache: "no-store" })
			.then(async (response) => {
				const data = await response.json() as { campaigns?: CampaignSummary[]; error?: string };
				if (!response.ok) throw new Error(data.error || t("campaigns.loadFailed"));
				if (active) { setCampaigns(data.campaigns ?? []); setError(null); }
			})
			.catch((cause: unknown) => active && setError(cause instanceof Error ? cause.message : t("campaigns.loadFailed")));
		void load();
		const stopPolling = startVisiblePolling(load, 60_000);
		return () => { active = false; stopPolling(); };
	}, [t]);

	return (
		<div className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8">
			<div className="mb-6 flex flex-wrap items-center justify-between gap-3">
				<div>
					<h1 className="text-2xl font-semibold text-neutral-900">{t("navigation.campaigns")}</h1>
					<p className="mt-1 text-sm text-neutral-600">{t("campaigns.intro")}</p>
				</div>
				<Button asChild>
					<Link href="/campaigns/new"><Plus className="mr-2 h-4 w-4" />{t("campaigns.new")}</Link>
				</Button>
			</div>

			{error && <p role="alert" className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

			{!campaigns && !error && (
				<div className="flex justify-center py-16 text-neutral-500"><Loader2 className="h-6 w-6 animate-spin" aria-label={t("common.loading")} /></div>
			)}

			{campaigns?.length === 0 && (
				<div className="rounded-2xl border border-dashed border-neutral-300 px-6 py-14 text-center">
					<Megaphone className="mx-auto h-10 w-10 text-teal-700" />
					<h2 className="mt-4 text-lg font-semibold text-neutral-900">{t("campaigns.emptyTitle")}</h2>
					<p className="mx-auto mt-2 max-w-md text-sm text-neutral-600">{t("campaigns.emptyBody")}</p>
					<Button asChild className="mt-6"><Link href="/campaigns/new">{t("campaigns.new")}</Link></Button>
				</div>
			)}

			{!!campaigns?.length && (
				<ul className="divide-y divide-neutral-200 overflow-hidden rounded-2xl border border-neutral-200">
					{campaigns.map((campaign) => {
						const progress = campaignProgress(campaign);
						return (
							<li key={campaign.id}>
								<Link href={`/campaigns/${campaign.id}`} className="block px-5 py-4 transition-colors hover:bg-neutral-50 focus-visible:bg-neutral-50 focus-visible:outline-none">
									<div className="flex flex-wrap items-center gap-2">
										<span className="min-w-0 flex-1 truncate font-medium text-neutral-900">{campaign.name}</span>
										<CampaignStatusBadge status={campaign.status} />
									</div>
									<div className="mt-1 truncate text-sm text-neutral-600">{campaign.fromAddress}</div>
									<CampaignProgressBar campaign={campaign} className="mt-3" />
									<div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-600">
										<span>{t("campaigns.progressLine", { done: progress.done, total: progress.attempted })}</span>
										{campaign.failed > 0 && <span className="text-red-700">{t("campaigns.failedCount", { count: campaign.failed })}</span>}
										{campaign.status === "running" && campaign.nextSendAt && <span>{t("campaigns.nextSend", { time: formatDateTime(campaign.nextSendAt, locale) })}</span>}
										{campaign.status !== "running" && <span>{t("campaigns.created", { time: formatDateTime(campaign.createdAt, locale) })}</span>}
									</div>
								</Link>
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}
