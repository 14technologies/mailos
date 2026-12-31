"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Download, Loader2, Pause, Pencil, Play, Send, Trash2, X } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { returnTo } from "@/lib/back-stack";
import { Button } from "@/components/ui/button";
import { CampaignProgressBar, CampaignStatusBadge, RECIPIENT_STATUS_KEYS, RECIPIENT_STATUS_STYLE, formatDateTime } from "@/components/campaigns/campaign-ui";
import { authFetch } from "@/lib/auth/client";
import { startVisiblePolling } from "@/lib/visible-polling";
import type { CampaignRecipientStatus, CampaignRecipientView, CampaignSummary } from "@/lib/campaigns/types";
import type { TranslationKey } from "@/lib/i18n/types";
import { cn } from "@/lib/utils";
import { CampaignEditForm } from "./campaign-edit-form";

const PAGE = 100;
const FILTERS: (CampaignRecipientStatus | "all")[] = ["all", "pending", "queued", "sent", "failed", "skipped", "unsubscribed"];
const DAY_KEYS: TranslationKey[] = ["campaigns.day.sun", "campaigns.day.mon", "campaigns.day.tue", "campaigns.day.wed", "campaigns.day.thu", "campaigns.day.fri", "campaigns.day.sat"];

export default function CampaignDetailPage() {
	const { t, locale } = useLanguage();
	const router = useRouter();
	const { id } = useParams<{ id: string }>();
	const [campaign, setCampaign] = useState<CampaignSummary | null>(null);
	const [recipients, setRecipients] = useState<CampaignRecipientView[]>([]);
	const [filter, setFilter] = useState<CampaignRecipientStatus | "all">("all");
	const [limit, setLimit] = useState(PAGE);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [editing, setEditing] = useState(false);

	// Arriving from "Save and send me a test" on the new-campaign page.
	useEffect(() => {
		const url = new URL(window.location.href);
		const tested = url.searchParams.get("tested");
		if (tested === null) return;
		setNotice(t("campaigns.testSent", { address: tested }));
		url.searchParams.delete("tested");
		window.history.replaceState(window.history.state, "", url.pathname + url.search);
	}, [t]);

	const load = useCallback(async () => {
		const params = new URLSearchParams({ limit: String(limit) });
		if (filter !== "all") params.set("status", filter);
		const response = await authFetch(`/api/campaigns/${id}?${params}`, { cache: "no-store" });
		const data = await response.json() as { campaign?: CampaignSummary; recipients?: CampaignRecipientView[]; error?: string };
		if (!response.ok || !data.campaign) throw new Error(data.error || t("campaigns.loadFailed"));
		setCampaign(data.campaign);
		setRecipients(data.recipients ?? []);
		setError(null);
	}, [id, filter, limit, t]);

	useEffect(() => {
		let active = true;
		const run = () => load().catch((cause: unknown) => active && setError(cause instanceof Error ? cause.message : t("campaigns.loadFailed")));
		void run();
		const stopPolling = startVisiblePolling(run, campaign?.status === "running" ? 15_000 : 60_000);
		return () => { active = false; stopPolling(); };
	}, [load, campaign?.status, t]);

	async function act(action: "start" | "pause" | "resume" | "cancel") {
		if (action === "cancel" && !window.confirm(t("campaigns.confirmCancel"))) return;
		setBusy(action);
		setNotice(null);
		try {
			const response = await authFetch(`/api/campaigns/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
			const data = await response.json() as { campaign?: CampaignSummary; error?: string };
			if (!response.ok || !data.campaign) throw new Error(data.error || t("campaigns.actionFailed"));
			setCampaign(data.campaign);
			await load();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("campaigns.actionFailed"));
		} finally {
			setBusy(null);
		}
	}

	async function sendTest() {
		setBusy("test");
		setNotice(null);
		try {
			const response = await authFetch(`/api/campaigns/${id}/test`, { method: "POST" });
			const data = await response.json() as { to?: string; error?: string };
			if (!response.ok) throw new Error(data.error || t("campaigns.actionFailed"));
			setNotice(t("campaigns.testSent", { address: data.to ?? "" }));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("campaigns.actionFailed"));
		} finally {
			setBusy(null);
		}
	}

	async function remove() {
		if (!window.confirm(t("campaigns.confirmDelete"))) return;
		setBusy("delete");
		const response = await authFetch(`/api/campaigns/${id}`, { method: "DELETE" });
		if (response.ok) returnTo("/campaigns", (path) => router.push(path), (path) => router.replace(path));
		else {
			const data = await response.json().catch(() => ({})) as { error?: string };
			setError(data.error || t("campaigns.actionFailed"));
			setBusy(null);
		}
	}

	if (!campaign) {
		return (
			<div className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8">
				{error ? <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : <div className="flex justify-center py-16 text-neutral-500"><Loader2 className="h-6 w-6 animate-spin" aria-label={t("common.loading")} /></div>}
			</div>
		);
	}

	const s = campaign.settings.schedule;
	const editable = campaign.status === "draft" || campaign.status === "paused";
	const counts: Record<CampaignRecipientStatus, number> = { pending: campaign.pending, queued: campaign.queued, sent: campaign.sent, failed: campaign.failed, skipped: campaign.skipped, unsubscribed: campaign.unsubscribed };
	const stats: [CampaignRecipientStatus, string][] = [["sent", "text-green-800"], ["queued", "text-blue-700"], ["pending", "text-neutral-800"], ["failed", "text-red-700"], ["skipped", "text-amber-800"], ["unsubscribed", "text-purple-700"]];
	const shownTotal = filter === "all" ? campaign.total : counts[filter];
	const days = [1, 2, 3, 4, 5, 6, 0].filter((d) => s.days.includes(d)).map((d) => t(DAY_KEYS[d])).join(", ");

	return (
		<div className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0">
					<div className="flex flex-wrap items-center gap-2">
						<h1 className="truncate text-2xl font-semibold text-neutral-900">{campaign.name}</h1>
						<CampaignStatusBadge status={campaign.status} />
					</div>
					<p className="mt-1 truncate text-sm text-neutral-600">{t("campaigns.fromLine", { from: campaign.fromAddress })}</p>
				</div>
				<div className="flex flex-wrap gap-2">
					{campaign.status === "draft" && <Button size="sm" disabled={!!busy} onClick={() => void act("start")}><Play className="mr-1.5 h-4 w-4" />{t("campaigns.action.start")}</Button>}
					{campaign.status === "paused" && <Button size="sm" disabled={!!busy} onClick={() => void act("resume")}><Play className="mr-1.5 h-4 w-4" />{t("campaigns.action.resume")}</Button>}
					{campaign.status === "running" && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act("pause")}><Pause className="mr-1.5 h-4 w-4" />{t("campaigns.action.pause")}</Button>}
					{editable && !editing && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { setNotice(null); setEditing(true); }}><Pencil className="mr-1.5 h-4 w-4" />{t("booking.edit")}</Button>}
					{(campaign.status === "draft" || campaign.status === "paused" || campaign.status === "running") && (
						<Button size="sm" variant="outline" disabled={!!busy} onClick={() => void sendTest()}>{busy === "test" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}{t("campaigns.action.test")}</Button>
					)}
					<Button size="sm" variant="outline" asChild><a href={`/api/campaigns/${id}/export`}><Download className="mr-1.5 h-4 w-4" />{t("campaigns.action.export")}</a></Button>
					{(campaign.status === "running" || campaign.status === "paused" || campaign.status === "draft") && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act("cancel")}><X className="mr-1.5 h-4 w-4" />{t("campaigns.action.cancel")}</Button>}
					{campaign.status !== "running" && <Button size="sm" variant="ghost" className="text-red-700" disabled={!!busy} onClick={() => void remove()}><Trash2 className="mr-1.5 h-4 w-4" />{t("campaigns.action.delete")}</Button>}
				</div>
			</div>

			{error && <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
			{notice && <p role="status" className="mt-4 rounded-xl bg-green-50 px-4 py-3 text-sm text-green-800">{notice}</p>}
			{campaign.pauseReason && <p className="mt-4 flex items-start gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{campaign.pauseReason}</p>}

			{editable && editing && (
				<CampaignEditForm
					campaign={campaign}
					onClose={() => setEditing(false)}
					onSaved={() => {
						setEditing(false);
						setNotice(t("campaigns.edit.saved"));
						void load().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : t("campaigns.loadFailed")));
					}}
				/>
			)}

			<div className="mt-6 rounded-2xl border border-neutral-200 p-5">
				<CampaignProgressBar campaign={campaign} />
				<div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
					{stats.map(([key, color]) => (
						<button key={key} type="button" onClick={() => { setFilter(key); setLimit(PAGE); }} className={cn("rounded-xl px-3 py-2 text-left hover:bg-neutral-50", filter === key && "bg-neutral-100")}>
							<div className={cn("text-xl font-semibold tabular-nums", color)}>{counts[key].toLocaleString(locale)}</div>
							<div className="text-xs text-neutral-600">{t(RECIPIENT_STATUS_KEYS[key])}</div>
						</button>
					))}
				</div>
				<dl className="mt-4 grid gap-x-6 gap-y-2 border-t border-neutral-100 pt-4 text-sm sm:grid-cols-2">
					{campaign.status === "running" && campaign.nextSendAt && <div className="flex gap-2"><dt className="text-neutral-600">{t("campaigns.info.next")}</dt><dd className="text-neutral-900">{formatDateTime(campaign.nextSendAt, locale)}</dd></div>}
					<div className="flex gap-2"><dt className="text-neutral-600">{t("campaigns.info.limit")}</dt><dd className="text-neutral-900">{t("campaigns.info.limitValue", { count: s.dailyLimit })}</dd></div>
					<div className="flex gap-2"><dt className="text-neutral-600">{t("campaigns.info.gap")}</dt><dd className="text-neutral-900">{t("campaigns.info.gapValue", { min: s.minGapSeconds, max: s.maxGapSeconds })}</dd></div>
					<div className="flex gap-2"><dt className="text-neutral-600">{t("campaigns.info.window")}</dt><dd className="text-neutral-900">{`${days} · ${s.windowStart}–${s.windowEnd} (${s.timeZone.replace(/_/g, " ")})`}</dd></div>
					{s.startAt && <div className="flex gap-2"><dt className="text-neutral-600">{t("campaigns.info.start")}</dt><dd className="text-neutral-900">{formatDateTime(s.startAt, locale)}</dd></div>}
					{campaign.finishedAt && <div className="flex gap-2"><dt className="text-neutral-600">{t("campaigns.info.finished")}</dt><dd className="text-neutral-900">{formatDateTime(campaign.finishedAt, locale)}</dd></div>}
				</dl>
			</div>

			<div className="mt-6">
				<div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label={t("campaigns.recipients")}>
					{FILTERS.map((key) => (
						<button key={key} type="button" role="tab" aria-selected={filter === key} onClick={() => { setFilter(key); setLimit(PAGE); }}
							className={cn("rounded-full border px-3 py-1 text-sm", filter === key ? "border-teal-700 bg-teal-700 text-white" : "border-neutral-300 text-neutral-700 hover:bg-neutral-50")}>
							{key === "all" ? t("campaigns.filter.all") : t(RECIPIENT_STATUS_KEYS[key])}
						</button>
					))}
				</div>
				<div className="overflow-x-auto rounded-2xl border border-neutral-200">
					<table className="w-full text-left text-sm sm:min-w-[640px]">
						<thead className="bg-neutral-50 text-xs text-neutral-600">
							<tr>
								<th className="hidden px-4 py-2.5 font-medium sm:table-cell">#</th>
								<th className="px-4 py-2.5 font-medium">{t("campaigns.table.recipient")}</th>
								<th className="px-4 py-2.5 font-medium">{t("campaigns.table.status")}</th>
								<th className="hidden px-4 py-2.5 font-medium sm:table-cell">{t("campaigns.table.time")}</th>
							</tr>
						</thead>
						<tbody>
							{recipients.map((r) => (
								<tr key={r.id} className="border-t border-neutral-100 align-top">
									<td className="hidden px-4 py-2.5 tabular-nums text-neutral-500 sm:table-cell">{r.position}</td>
									<td className="px-4 py-2.5">
										<div className="break-all text-neutral-900">{r.email}</div>
										{r.name && <div className="text-xs text-neutral-500">{r.name}</div>}
										{r.error && <div className="mt-0.5 text-xs text-red-700">{r.error}</div>}
										{(r.sentAt ?? r.scheduledFor) && <div className="mt-0.5 text-xs text-neutral-500 sm:hidden">{formatDateTime(r.sentAt ?? r.scheduledFor, locale)}</div>}
									</td>
									<td className="px-4 py-2.5"><span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", RECIPIENT_STATUS_STYLE[r.status])}>{t(RECIPIENT_STATUS_KEYS[r.status])}</span></td>
									<td className="hidden px-4 py-2.5 text-neutral-700 sm:table-cell">{formatDateTime(r.sentAt ?? r.scheduledFor, locale)}</td>
								</tr>
							))}
							{!recipients.length && <tr><td colSpan={4} className="px-4 py-8 text-center text-neutral-500">{t("campaigns.table.empty")}</td></tr>}
						</tbody>
					</table>
				</div>
				{recipients.length < shownTotal && recipients.length >= limit && (
					<div className="mt-3 flex justify-center"><Button variant="outline" size="sm" onClick={() => setLimit((n) => n + PAGE)}>{t("campaigns.table.more")}</Button></div>
				)}
			</div>
		</div>
	);
}
