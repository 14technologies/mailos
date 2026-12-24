"use client";

import { useState, type FormEvent } from "react";
import { Loader2 } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { authFetch } from "@/lib/auth/client";
import { DESIGN_LIMITS, safeButtonUrl } from "@/lib/campaigns/design";
import { SCHEDULE_LIMITS } from "@/lib/campaigns/schedule";
import type { CampaignSummary } from "@/lib/campaigns/types";
import type { TranslationKey } from "@/lib/i18n/types";
import { cn } from "@/lib/utils";

const DAY_KEYS: TranslationKey[] = ["campaigns.day.sun", "campaigns.day.mon", "campaigns.day.tue", "campaigns.day.wed", "campaigns.day.thu", "campaigns.day.fri", "campaigns.day.sat"];
/** Monday first, the international (ISO) order. */
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Changes the text and the pace of a draft or paused campaign; its list and sender stay as they are. */
export function CampaignEditForm({ campaign, onSaved, onClose }: { campaign: CampaignSummary; onSaved: () => void; onClose: () => void }) {
	const { t } = useLanguage();
	const { settings } = campaign;
	const [name, setName] = useState(campaign.name);
	const [subject, setSubject] = useState(campaign.subjectTemplate);
	const [body, setBody] = useState(campaign.bodyTemplate);
	const [heading, setHeading] = useState(settings.design.heading);
	const [buttonText, setButtonText] = useState(settings.design.buttonText);
	const [buttonUrl, setButtonUrl] = useState(settings.design.buttonUrl);
	const [dailyLimit, setDailyLimit] = useState(String(settings.schedule.dailyLimit));
	const [minGap, setMinGap] = useState(String(settings.schedule.minGapSeconds));
	const [maxGap, setMaxGap] = useState(String(settings.schedule.maxGapSeconds));
	const [windowStart, setWindowStart] = useState(settings.schedule.windowStart);
	const [windowEnd, setWindowEnd] = useState(settings.schedule.windowEnd);
	const [days, setDays] = useState(settings.schedule.days);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const designed = settings.design.style === "designed";

	async function save(event: FormEvent) {
		event.preventDefault();
		if (!subject.trim() && !settings.columns.subject) return setError(t("campaigns.problem.subject"));
		if (!body.trim() && !settings.columns.body) return setError(t("campaigns.problem.body"));
		// A link made of a merge field ({{Link}}) is checked per row when sending.
		if (designed && buttonText.trim() && !buttonUrl.trim().startsWith("{{") && !safeButtonUrl(buttonUrl.replace(/\{\{[^{}]*\}\}/g, "x"))) return setError(t("campaigns.problem.buttonUrl"));
		if (!days.length) return setError(t("campaigns.problem.days"));
		setSaving(true);
		setError(null);
		try {
			const response = await authFetch(`/api/campaigns/${campaign.id}`, {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					name,
					subjectTemplate: subject,
					bodyTemplate: body,
					settings: {
						schedule: { ...settings.schedule, dailyLimit: Number(dailyLimit), minGapSeconds: Number(minGap), maxGapSeconds: Math.max(Number(minGap), Number(maxGap)), windowStart, windowEnd, days },
						design: { ...settings.design, heading, buttonText, buttonUrl },
					},
				}),
			});
			const data = await response.json().catch(() => ({})) as { error?: string };
			if (!response.ok) throw new Error(data.error || t("campaigns.saveFailed"));
			onSaved();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("campaigns.saveFailed"));
			setSaving(false);
		}
	}

	return (
		<form onSubmit={(event) => void save(event)} aria-labelledby="campaign-edit-title" className="mt-6 space-y-4 rounded-2xl border border-neutral-200 p-5">
			<div>
				<h2 id="campaign-edit-title" className="font-semibold text-neutral-900">{t("campaigns.edit.title")}</h2>
				<p className="mt-0.5 text-sm text-neutral-600">{t(campaign.sent > 0 ? "campaigns.edit.hintStarted" : "campaigns.edit.hint")}</p>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor="edit-name">{t("campaigns.field.name")}</Label>
				<Input id="edit-name" className="max-sm:h-11" value={name} onChange={(event) => setName(event.target.value)} maxLength={200} required />
			</div>
			<div className="space-y-1.5">
				<Label htmlFor="edit-subject">{t("campaigns.field.subject")}</Label>
				<Input id="edit-subject" className="max-sm:h-11" value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={998} placeholder={settings.columns.subject ? t("campaigns.field.fromColumn", { column: settings.columns.subject }) : undefined} />
			</div>
			{designed && (
				<div className="space-y-1.5">
					<Label htmlFor="edit-heading">{t("campaigns.design.heading")}</Label>
					<Input id="edit-heading" className="max-sm:h-11" value={heading} onChange={(event) => setHeading(event.target.value)} maxLength={DESIGN_LIMITS.heading} />
				</div>
			)}
			<div className="space-y-1.5">
				<Label htmlFor="edit-body">{t("campaigns.field.body")}</Label>
				<Textarea id="edit-body" value={body} onChange={(event) => setBody(event.target.value)} rows={10} maxLength={100_000} placeholder={settings.columns.body ? t("campaigns.field.fromColumn", { column: settings.columns.body }) : undefined} />
				<p className="text-xs text-neutral-500">{t("campaigns.field.fallbackTip")}</p>
			</div>
			{designed && (
				<div className="grid gap-4 sm:grid-cols-2">
					<div className="space-y-1.5">
						<Label htmlFor="edit-button-text">{t("campaigns.design.buttonText")}</Label>
						<Input id="edit-button-text" className="max-sm:h-11" value={buttonText} onChange={(event) => setButtonText(event.target.value)} maxLength={DESIGN_LIMITS.buttonText} />
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="edit-button-url">{t("campaigns.design.buttonUrl")}</Label>
						{/* Not type="url": the link may be a merge field such as {{Link}}. */}
						<Input id="edit-button-url" className="max-sm:h-11" inputMode="url" value={buttonUrl} onChange={(event) => setButtonUrl(event.target.value)} maxLength={DESIGN_LIMITS.buttonUrl} placeholder="https://example.com" />
					</div>
				</div>
			)}
			<div className="grid gap-4 sm:grid-cols-3">
				<div className="space-y-1.5">
					<Label htmlFor="edit-daily">{t("campaigns.send.dailyLimit")}</Label>
					<Input id="edit-daily" className="max-sm:h-11" type="number" required min={1} max={SCHEDULE_LIMITS.maxDailyLimit} value={dailyLimit} onChange={(event) => setDailyLimit(event.target.value)} />
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="edit-min-gap">{t("campaigns.send.gapMin")}</Label>
					<Input id="edit-min-gap" className="max-sm:h-11" type="number" required min={SCHEDULE_LIMITS.minGapSeconds} value={minGap} onChange={(event) => setMinGap(event.target.value)} />
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="edit-max-gap">{t("campaigns.send.gapMax")}</Label>
					<Input id="edit-max-gap" className="max-sm:h-11" type="number" required min={SCHEDULE_LIMITS.minGapSeconds} value={maxGap} onChange={(event) => setMaxGap(event.target.value)} />
				</div>
			</div>
			<div className="grid gap-4 sm:grid-cols-2">
				<fieldset>
					<legend className="mb-2 text-sm font-medium text-neutral-800">{t("campaigns.send.days")}</legend>
					<div className="flex flex-wrap gap-1.5">
						{DAY_ORDER.map((day) => {
							const on = days.includes(day);
							return (
								<button key={day} type="button" aria-pressed={on} onClick={() => setDays(on ? days.filter((item) => item !== day) : [...days, day].sort())}
									className={cn("min-w-12 rounded-full border px-3 py-1.5 text-sm max-sm:min-h-11", on ? "border-teal-700 bg-teal-700 text-white" : "border-neutral-300 text-neutral-700 hover:bg-neutral-50")}>
									{t(DAY_KEYS[day])}
								</button>
							);
						})}
					</div>
				</fieldset>
				<fieldset>
					<legend className="mb-2 text-sm font-medium text-neutral-800">{t("campaigns.send.hours")}</legend>
					<div className="flex items-center gap-2">
						<Input aria-label={t("campaigns.send.hoursFrom")} className="max-sm:h-11" type="time" required value={windowStart} onChange={(event) => setWindowStart(event.target.value)} />
						<span className="text-sm text-neutral-600">–</span>
						<Input aria-label={t("campaigns.send.hoursTo")} className="max-sm:h-11" type="time" required value={windowEnd} onChange={(event) => setWindowEnd(event.target.value)} />
					</div>
					<p className="mt-1.5 text-xs text-neutral-500">{settings.schedule.timeZone.replace(/_/g, " ")}</p>
				</fieldset>
			</div>
			{error && <p role="alert" className="text-sm text-red-700">{error}</p>}
			<div className="flex flex-wrap gap-2">
				<Button type="submit" className="max-sm:min-h-11" disabled={saving}>{saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{t("rules.saveChanges")}</Button>
				<Button type="button" className="max-sm:min-h-11" variant="outline" disabled={saving} onClick={onClose}>{t("common.cancel")}</Button>
			</div>
		</form>
	);
}
