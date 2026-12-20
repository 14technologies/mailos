"use client";

import { useEffect, useState } from "react";
import { Loader2, Sparkles } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { authFetch } from "@/lib/auth/client";
import { CAMPAIGN_ASSIST_LIMITS, CAMPAIGN_ASSIST_TONES, type CampaignAssistResult, type CampaignAssistTone } from "@/lib/campaigns/assist";
import type { TranslationKey } from "@/lib/i18n/types";
import { cn } from "@/lib/utils";

const TONE_KEYS: Record<CampaignAssistTone, TranslationKey> = {
	friendly: "campaigns.ai.tone.friendly",
	professional: "campaigns.ai.tone.professional",
	short: "campaigns.ai.tone.short",
};

/**
 * "Write it with AI": the sender says in a line what the campaign is about and gets a subject,
 * message and (designed emails) heading, preview text and button, using the spreadsheet's columns
 * as merge fields. Shown only when the organisation has AI turned on.
 */
export function CampaignAiWriter({
	columns,
	sample,
	senderName,
	designed,
	onWritten,
	canUndo,
	onUndo,
}: {
	columns: string[];
	sample: Record<string, string> | undefined;
	senderName: string;
	designed: boolean;
	onWritten: (result: CampaignAssistResult) => void;
	canUndo: boolean;
	onUndo: () => void;
}) {
	const { t } = useLanguage();
	const [available, setAvailable] = useState(false);
	const [brief, setBrief] = useState("");
	const [tone, setTone] = useState<CampaignAssistTone>("friendly");
	const [writing, setWriting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [written, setWritten] = useState(false);

	useEffect(() => {
		let cancelled = false;
		authFetch("/api/agent/availability")
			.then((response) => response.ok ? response.json() as Promise<{ enabled?: boolean }> : null)
			.then((data) => { if (!cancelled) setAvailable(!!data?.enabled); })
			.catch(() => undefined);
		return () => { cancelled = true; };
	}, []);

	if (!available) return null;

	async function write() {
		if (brief.trim().length < 3 || writing) return;
		setWriting(true);
		setError(null);
		try {
			// Only the column names and a shortened example row leave the page, never the whole list,
			// and never an address or phone number from it.
			const example = sample ? Object.fromEntries(columns
				.map((column) => [column, (sample[column] ?? "").slice(0, CAMPAIGN_ASSIST_LIMITS.sampleValue)])
				.filter(([, value]) => value && !/@|\d{6,}|\+\d/.test(value))) : undefined;
			const response = await authFetch("/api/campaigns/assist", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ brief, tone, columns, sample: example, senderName, designed }),
			});
			const data = await response.json().catch(() => ({})) as { result?: CampaignAssistResult; error?: string };
			if (!response.ok || !data.result) throw new Error(data.error || t("campaigns.ai.failed"));
			onWritten(data.result);
			setWritten(true);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("campaigns.ai.failed"));
		} finally {
			setWriting(false);
		}
	}

	return (
		<div className="mb-5 rounded-xl border border-teal-200 bg-teal-50/60 p-4">
			<div className="mb-2 flex items-center gap-2">
				<Sparkles className="h-4 w-4 text-teal-700" />
				<p className="text-sm font-semibold text-neutral-900">{t("campaigns.ai.title")}</p>
			</div>
			<p className="mb-3 text-xs text-neutral-600">{t("campaigns.ai.hint")}</p>
			<Textarea
				aria-label={t("campaigns.ai.title")}
				value={brief}
				onChange={(event) => setBrief(event.target.value)}
				onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void write(); }}
				rows={2}
				maxLength={CAMPAIGN_ASSIST_LIMITS.brief}
				placeholder={t("campaigns.ai.placeholder")}
				className="bg-white"
			/>
			<div className="mt-3 flex flex-wrap items-center gap-2">
				<div role="radiogroup" aria-label={t("campaigns.ai.tone")} className="flex flex-wrap gap-1.5">
					{CAMPAIGN_ASSIST_TONES.map((option) => (
						<button
							key={option}
							type="button"
							role="radio"
							aria-checked={tone === option}
							onClick={() => setTone(option)}
							className={cn("rounded-full border px-3 py-1 text-xs", tone === option ? "border-teal-700 bg-teal-700 text-white" : "border-neutral-300 bg-white text-neutral-700 hover:border-teal-400")}
						>
							{t(TONE_KEYS[option])}
						</button>
					))}
				</div>
				<span className="flex-1" />
				{canUndo && !writing && (
					<button type="button" onClick={() => { onUndo(); setWritten(false); }} className="text-xs font-medium text-neutral-600 underline-offset-2 hover:underline">{t("campaigns.ai.undo")}</button>
				)}
				<Button type="button" size="sm" disabled={writing || brief.trim().length < 3} onClick={() => void write()} className="bg-teal-700 text-white hover:bg-teal-800">
					{writing ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
					{writing ? t("campaigns.ai.writing") : written ? t("campaigns.ai.rewrite") : t("campaigns.ai.write")}
				</Button>
			</div>
			{written && !error && !writing && <p role="status" className="mt-2 text-xs text-teal-900">{t("campaigns.ai.done")}</p>}
			{error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}
		</div>
	);
}
