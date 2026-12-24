"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { AlertTriangle, Check, ChevronDown, Download, FileSpreadsheet, Loader2, Send, Sparkles, Upload } from "@/components/icons";
import { CampaignAiWriter } from "@/components/campaigns/campaign-ai-writer";
import { contactRequest, useContactGroups } from "@/components/contacts/contact-book-client";
import { useLanguage } from "@/components/language-provider";
import { useSelectedMailbox } from "@/components/mailbox-provider";
import { canSendFrom } from "@/components/mailbox-provider-utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { authFetch } from "@/lib/auth/client";
import { DEFAULT_DESIGN, DESIGN_LIMITS, safeButtonUrl, type CampaignDesign } from "@/lib/campaigns/design";
import { cleanEmail, isValidRecipientEmail, missingFields, renderMessage } from "@/lib/campaigns/merge";
import { DEFAULT_SCHEDULE, SCHEDULE_LIMITS, planNextSend, type CampaignSchedule } from "@/lib/campaigns/schedule";
import { TEMPLATE_GRID, gridToCsv, gridToXlsx, readSpreadsheet, type SheetData } from "@/lib/campaigns/spreadsheet";
import type { CampaignSummary, CreateCampaignInput } from "@/lib/campaigns/types";
import type { CampaignAssistResult } from "@/lib/campaigns/assist";
import { campaignMessageTips, greetingLine, type CampaignTip } from "@/lib/campaigns/tips";
import type { TranslationKey } from "@/lib/i18n/types";
import { cn } from "@/lib/utils";

const DAY_KEYS: TranslationKey[] = ["campaigns.day.sun", "campaigns.day.mon", "campaigns.day.tue", "campaigns.day.wed", "campaigns.day.thu", "campaigns.day.fri", "campaigns.day.sat"];
/** Monday first, the international (ISO) order. */
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Ready-made sending speeds, so nobody has to think in seconds; Custom shows the numbers. */
type Pace = "gentle" | "balanced" | "fast";
const PACES: Record<Pace, Pick<CampaignSchedule, "dailyLimit" | "minGapSeconds" | "maxGapSeconds">> = {
	gentle: { dailyLimit: 50, minGapSeconds: 120, maxGapSeconds: 300 },
	balanced: { dailyLimit: 150, minGapSeconds: 60, maxGapSeconds: 180 },
	fast: { dailyLimit: 400, minGapSeconds: 20, maxGapSeconds: 60 },
};
const PACE_ORDER: (Pace | "custom")[] = ["gentle", "balanced", "fast", "custom"];
const PACE_LABELS: Record<Pace | "custom", TranslationKey> = { gentle: "campaigns.pace.gentle", balanced: "campaigns.pace.balanced", fast: "campaigns.pace.fast", custom: "campaigns.pace.custom" };
const PACE_HINTS: Record<Pace | "custom", TranslationKey> = { gentle: "campaigns.pace.gentleHint", balanced: "campaigns.pace.balancedHint", fast: "campaigns.pace.fastHint", custom: "campaigns.pace.customHint" };

function paceOf(schedule: CampaignSchedule): Pace | null {
	return (Object.keys(PACES) as Pace[]).find((pace) => {
		const preset = PACES[pace];
		return preset.dailyLimit === schedule.dailyLimit && preset.minGapSeconds === schedule.minGapSeconds && preset.maxGapSeconds === schedule.maxGapSeconds;
	}) ?? null;
}

function tipText(tip: CampaignTip, t: ReturnType<typeof useLanguage>["t"]): string {
	switch (tip.kind) {
		case "personal": return t("campaigns.tip.personal");
		case "subjectLong": return t("campaigns.tip.subjectLong");
		case "shouting": return t("campaigns.tip.shouting");
		case "spammy": return t("campaigns.tip.spammy", { phrase: tip.phrase });
		case "links": return t("campaigns.tip.links");
	}
}

function guessColumn(data: SheetData, test: RegExp, exclude: string[] = []): string | null {
	return data.columns.find((c) => !exclude.includes(c) && test.test(c.trim())) ?? null;
}

/** The column whose values are mostly email addresses; a header named "Email" wins a tie. */
function guessEmailColumn(data: SheetData): string {
	const sample = data.rows.slice(0, 200);
	let best = data.columns[0] ?? "";
	let bestScore = -1;
	for (const column of data.columns) {
		const valid = sample.filter((row) => isValidRecipientEmail(cleanEmail(row[column] ?? ""))).length;
		const score = valid * 2 + (/^(e-?mail|email address|e-?mail id|to)$/i.test(column.trim()) ? 1 : 0);
		if (score > bestScore) { best = column; bestScore = score; }
	}
	return best;
}

function browserTimeZone(): string {
	try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
}

function timeZones(current: string): string[] {
	const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
	const list = intl.supportedValuesOf ? intl.supportedValuesOf("timeZone") : [];
	return [...new Set(["UTC", current, ...list])];
}

/** Rough number of sending days, from the daily limit and how many gaps fit in the sending hours. */
function estimateDays(count: number, schedule: CampaignSchedule): number {
	if (!count) return 0;
	const [sh, sm] = schedule.windowStart.split(":").map(Number);
	const [eh, em] = schedule.windowEnd.split(":").map(Number);
	let minutes = (eh * 60 + em) - (sh * 60 + sm);
	if (minutes <= 0) minutes += 24 * 60;
	const averageGap = (schedule.minGapSeconds + schedule.maxGapSeconds) / 2;
	const perDay = Math.max(1, Math.min(schedule.dailyLimit, Math.floor((minutes * 60) / averageGap) + 1));
	return Math.ceil(count / perDay);
}

function downloadTemplate(kind: "csv" | "xlsx") {
	const blob = kind === "csv"
		? new Blob([gridToCsv(TEMPLATE_GRID)], { type: "text/csv;charset=utf-8" })
		: new Blob([gridToXlsx(TEMPLATE_GRID)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = `mailos-campaign-template.${kind}`;
	document.body.appendChild(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Section({ step, title, description, children }: { step: number; title: string; description?: string; children: React.ReactNode }) {
	return (
		<section className="rounded-2xl border border-neutral-200 p-5 md:p-6" aria-labelledby={`step-${step}`}>
			<div className="mb-4 flex items-start gap-3">
				<span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-700 text-sm font-semibold text-white">{step}</span>
				<div>
					<h2 id={`step-${step}`} className="font-semibold text-neutral-900">{title}</h2>
					{description && <p className="mt-0.5 text-sm text-neutral-600">{description}</p>}
				</div>
			</div>
			{children}
		</section>
	);
}

export default function NewCampaignPage() {
	const { t } = useLanguage();
	const router = useRouter();
	const { mailboxes } = useSelectedMailbox();
	const fileInput = useRef<HTMLInputElement>(null);
	const bodyRef = useRef<HTMLTextAreaElement>(null);
	const subjectRef = useRef<HTMLInputElement>(null);
	const headingRef = useRef<HTMLInputElement>(null);
	const [lastFocus, setLastFocus] = useState<"subject" | "body" | "heading">("body");

	const [fileName, setFileName] = useState("");
	const [sheet, setSheet] = useState<SheetData | null>(null);
	const [fileError, setFileError] = useState<string | null>(null);
	const [reading, setReading] = useState(false);
	const [dragging, setDragging] = useState(false);
	const { lists } = useContactGroups(t("contacts.loadFailed"));
	const [listId, setListId] = useState("");

	const [emailColumn, setEmailColumn] = useState("");
	const [nameColumn, setNameColumn] = useState("");
	const [subjectColumn, setSubjectColumn] = useState("");
	const [bodyColumn, setBodyColumn] = useState("");

	const [name, setName] = useState("");
	const [chosenSender, setSender] = useState("");
	const [subject, setSubject] = useState("");
	const [body, setBody] = useState("");
	const [previewIndex, setPreviewIndex] = useState(0);
	const [design, setDesign] = useState<CampaignDesign>(DEFAULT_DESIGN);
	const [previewHeight, setPreviewHeight] = useState(480);
	const designed = design.style === "designed";
	const updateDesign = (patch: Partial<CampaignDesign>) => setDesign((current) => ({ ...current, ...patch }));

	const [schedule, setSchedule] = useState<CampaignSchedule>({ ...DEFAULT_SCHEDULE, timeZone: browserTimeZone() });
	const [startMode, setStartMode] = useState<"now" | "later">("now");
	const [startLocal, setStartLocal] = useState("");
	const [trackOpens, setTrackOpens] = useState(false);
	const [unsubscribeLink, setUnsubscribeLink] = useState(true);
	const [stopAfterFailures, setStopAfterFailures] = useState(5);
	const [saving, setSaving] = useState<"draft" | "start" | "test" | null>(null);
	const [showColumns, setShowColumns] = useState(false);
	const [customPace, setCustomPace] = useState(false);
	/** What the form held before the AI wrote it, for Undo. */
	const [beforeAi, setBeforeAi] = useState<{ name: string; subject: string; body: string; design: CampaignDesign } | null>(null);
	const [submitError, setSubmitError] = useState<string | null>(null);

	const senderOptions = useMemo(() => mailboxes.filter(canSendFrom).flatMap((mailbox) => {
		const addresses = mailbox.senderAddresses?.length ? mailbox.senderAddresses : [`${mailbox.localPart}@${mailbox.hostname}`];
		return addresses.map((address) => ({ value: `${mailbox.id}|${address}`, mailboxId: mailbox.id, address, label: mailbox.displayName ? `${mailbox.displayName} <${address}>` : address, displayName: mailbox.displayName }));
	}), [mailboxes]);
	// The first address is preselected until the user picks one.
	const sender = chosenSender || senderOptions[0]?.value || "";
	const zones = useMemo(() => timeZones(schedule.timeZone), [schedule.timeZone]);

	function applyAi(result: CampaignAssistResult) {
		setBeforeAi((current) => current ?? { name, subject, body, design });
		if (result.name && (!name || name === fileName.replace(/\.[^.]+$/, ""))) setName(result.name);
		setSubject(result.subject);
		setBody(result.body);
		setDesign((current) => ({
			...current,
			heading: result.heading || current.heading,
			preheader: result.preheader || current.preheader,
			buttonText: result.buttonText || current.buttonText,
			buttonUrl: result.buttonUrl || current.buttonUrl,
		}));
	}

	function undoAi() {
		if (!beforeAi) return;
		setName(beforeAi.name);
		setSubject(beforeAi.subject);
		setBody(beforeAi.body);
		setDesign(beforeAi.design);
		setBeforeAi(null);
	}

	/** Takes over the rows of a file or a contact list and guesses which column is which. */
	function applySheet(data: SheetData, source: string) {
		setSheet(data);
		setFileName(source);
		const email = guessEmailColumn(data);
		setEmailColumn(email);
		setNameColumn(guessColumn(data, /^(first[\s_-]?name|name|full[\s_-]?name|contact([\s_-]?name)?|company)$/i, [email]) ?? "");
		const subjectCol = guessColumn(data, /subject/i, [email]) ?? "";
		setSubjectColumn(subjectCol);
		setBodyColumn(guessColumn(data, /^(body|message|email[\s_-]?(body|text|message|content)|content)$/i, [email, subjectCol]) ?? "");
		setPreviewIndex(0);
	}

	async function loadFile(file: File) {
		setReading(true);
		setFileError(null);
		try {
			const data = await readSpreadsheet(file);
			if (!data.rows.length) throw new Error("empty");
			applySheet(data, file.name);
			setListId("");
			if (!name) setName(file.name.replace(/\.[^.]+$/, ""));
		} catch (error) {
			const code = error instanceof Error ? error.message : "";
			setFileError(code === "old-excel" ? t("campaigns.file.oldExcel") : code === "empty" ? t("campaigns.file.empty") : t("campaigns.file.unreadable"));
		} finally {
			setReading(false);
		}
	}

	async function loadList(id: string) {
		setListId(id);
		if (!id) return;
		setReading(true);
		setFileError(null);
		try {
			const data = await contactRequest<SheetData & { name: string }>(`lists/${encodeURIComponent(id)}/rows`, t("contacts.loadFailed"));
			if (!data.rows.length) throw new Error(t("campaigns.list.empty"));
			applySheet({ columns: data.columns, rows: data.rows }, data.name);
			if (!name) setName(data.name);
		} catch (error) {
			setListId("");
			setFileError(error instanceof Error ? error.message : t("contacts.loadFailed"));
		} finally {
			setReading(false);
		}
	}

	// "Email this list" on the Contacts page opens this page with the list already chosen.
	const openedList = useRef(false);
	useEffect(() => {
		const id = new URLSearchParams(window.location.search).get("list");
		if (openedList.current || !id) return;
		openedList.current = true;
		void loadList(id);
	});

	function onFile(event: ChangeEvent<HTMLInputElement>) {
		const file = event.target.files?.[0];
		if (file) void loadFile(file);
		event.target.value = "";
	}

	function onDrop(event: DragEvent) {
		event.preventDefault();
		setDragging(false);
		const file = event.dataTransfer.files?.[0];
		if (file) void loadFile(file);
	}

	const checked = useMemo(() => {
		const status: ("ok" | "invalid" | "duplicate")[] = [];
		if (!sheet || !emailColumn) return { valid: 0, invalid: 0, duplicate: 0, status };
		const seen = new Set<string>();
		let valid = 0; let invalid = 0; let duplicate = 0;
		for (const row of sheet.rows) {
			const email = cleanEmail(row[emailColumn] ?? "");
			if (!isValidRecipientEmail(email)) { invalid++; status.push("invalid"); }
			else if (seen.has(email)) { duplicate++; status.push("duplicate"); }
			else { seen.add(email); valid++; status.push("ok"); }
		}
		return { valid, invalid, duplicate, status };
	}, [sheet, emailColumn]);

	function insertField(column: string) {
		const token = `{{${column}}}`;
		const focus = lastFocus === "heading" && !designed ? "body" : lastFocus;
		const target = focus === "subject" ? subjectRef.current : focus === "heading" ? headingRef.current : bodyRef.current;
		const value = focus === "subject" ? subject : focus === "heading" ? design.heading : body;
		const setValue = focus === "subject" ? setSubject : focus === "heading" ? (next: string) => updateDesign({ heading: next.slice(0, DESIGN_LIMITS.heading) }) : setBody;
		const start = target?.selectionStart ?? value.length;
		const end = target?.selectionEnd ?? value.length;
		setValue(value.slice(0, start) + token + value.slice(end));
		requestAnimationFrame(() => {
			target?.focus();
			target?.setSelectionRange(start + token.length, start + token.length);
		});
	}

	const row = sheet?.rows[previewIndex] ?? {};
	const previewSubjectTemplate = subjectColumn && row[subjectColumn]?.trim() ? row[subjectColumn] : subject;
	const previewBodyTemplate = bodyColumn && row[bodyColumn]?.trim() ? row[bodyColumn] : body;
	const preview = sheet ? renderMessage(previewSubjectTemplate, previewBodyTemplate, { email: cleanEmail(row[emailColumn] ?? ""), name: nameColumn ? row[nameColumn] ?? "" : "", ...row }, {
		unsubscribeUrl: unsubscribeLink ? "https://…/unsubscribe" : null,
		footer: t("campaigns.unsubscribeFooter"),
		design,
		logoUrl: typeof window === "undefined" ? null : `${window.location.origin}/api/branding/email-logo`,
		logoAlt: senderOptions.find((o) => o.value === sender)?.displayName || "Logo",
		unsubscribeLabel: t("campaigns.design.unsubscribe"),
	}) : null;
	const designTexts = designed ? `\n${design.heading}\n${design.preheader}\n${design.buttonText}\n${design.buttonUrl}\n${design.footer}` : "";
	const unknownFields = sheet ? missingFields(`${subject}\n${body}${designTexts}`, [...sheet.columns, "email", "name"]) : [];
	// Tips only for what is typed here; a subject or message taken from a column is the sender's own per row.
	const tips = sheet ? campaignMessageTips(subjectColumn ? "" : subject, bodyColumn ? "" : body, nameColumn || null) : [];
	const days = estimateDays(checked.valid, schedule);
	const previewStatus = checked.status[previewIndex] ?? "ok";
	// When the first email would go out, so a campaign started after hours doesn't look stuck.
	const startAtIso = startMode === "later" && startLocal ? new Date(startLocal).toISOString() : null;
	const firstSend = useMemo(() => {
		if (!schedule.days.length || (startMode === "later" && !startLocal)) return null;
		try { return planNextSend({ ...schedule, startAt: startAtIso }, new Date(), null, () => 0); } catch { return null; }
	}, [schedule, startMode, startLocal, startAtIso]);
	const firstSendText = firstSend ? new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: schedule.timeZone }).format(firstSend) : "";

	const problems: string[] = [];
	if (!sheet) problems.push(t("campaigns.problem.file"));
	if (sheet && !checked.valid) problems.push(t("campaigns.problem.noValid"));
	if (!sender) problems.push(t("campaigns.problem.sender"));
	if (!subject.trim() && !subjectColumn) problems.push(t("campaigns.problem.subject"));
	if (!body.trim() && !bodyColumn) problems.push(t("campaigns.problem.body"));
	if (startMode === "later" && !startLocal) problems.push(t("campaigns.problem.startTime"));
	if (!schedule.days.length) problems.push(t("campaigns.problem.days"));
	// A link made only of a merge field ({{Link}}) is checked per row when sending; a typed one is checked here.
	if (designed && design.buttonText.trim() && (!design.buttonUrl.trim() || (!design.buttonUrl.trim().startsWith("{{") && !safeButtonUrl(design.buttonUrl.replace(/\{\{[^{}]*\}\}/g, "x"))))) {
		problems.push(t("campaigns.problem.buttonUrl"));
	}

	const pace = paceOf(schedule);
	const showPaceFields = customPace || !pace;

	function updateSchedule(patch: Partial<CampaignSchedule>) {
		setSchedule((current) => ({ ...current, ...patch }));
	}

	async function save(mode: "start" | "draft" | "test") {
		const start = mode === "start";
		if (!sheet || problems.length) return;
		const option = senderOptions.find((o) => o.value === sender);
		if (!option) return;
		setSaving(mode);
		setSubmitError(null);
		try {
			const startAt = startAtIso;
			const input: CreateCampaignInput = {
				name: name.trim() || fileName,
				mailboxId: option.mailboxId,
				fromAddress: option.displayName ? `"${option.displayName.replace(/"/g, "")}" <${option.address}>` : option.address,
				subjectTemplate: subject,
				bodyTemplate: body,
				settings: {
					schedule: { ...schedule, startAt },
					columns: { email: emailColumn, name: nameColumn || null, subject: subjectColumn || null, body: bodyColumn || null },
					trackOpens,
					unsubscribeLink,
					stopAfterFailures,
					design,
				},
				rows: sheet.rows,
			};
			const response = await authFetch("/api/campaigns", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
			const data = await response.json() as { campaign?: CampaignSummary; error?: string };
			if (!response.ok || !data.campaign) throw new Error(data.error || t("campaigns.saveFailed"));
			if (start) {
				const started = await authFetch(`/api/campaigns/${data.campaign.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "start" }) });
				if (!started.ok) {
					const failure = await started.json().catch(() => ({})) as { error?: string };
					throw new Error(failure.error || t("campaigns.startFailed"));
				}
			}
			if (mode === "test") {
				// Saved as a draft first, so the test is exactly what the campaign will send.
				const tested = await authFetch(`/api/campaigns/${data.campaign.id}/test`, { method: "POST" });
				const result = await tested.json().catch(() => ({})) as { to?: string; error?: string };
				router.replace(tested.ok ? `/campaigns/${data.campaign.id}?tested=${encodeURIComponent(result.to ?? "")}` : `/campaigns/${data.campaign.id}`);
				return;
			}
			// In place of this form, so Back from the new campaign goes to the list.
			router.replace(`/campaigns/${data.campaign.id}`);
		} catch (error) {
			setSubmitError(error instanceof Error ? error.message : t("campaigns.saveFailed"));
			setSaving(null);
		}
	}

	const columnOptions = sheet?.columns ?? [];

	return (
		<div className="mx-auto w-full max-w-4xl px-4 py-6 md:px-8">
			<h1 className="text-2xl font-semibold text-neutral-900">{t("campaigns.new")}</h1>
			<p className="mt-1 mb-6 text-sm text-neutral-600">{t("campaigns.newIntro")}</p>

			<div className="space-y-5">
				<Section step={1} title={t("campaigns.step.file")} description={t("campaigns.step.fileHint")}>
					<div
						onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
						onDragLeave={() => setDragging(false)}
						onDrop={onDrop}
						className={cn("flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors", dragging ? "border-teal-600 bg-teal-50" : "border-neutral-300")}
					>
						{reading ? <Loader2 className="h-7 w-7 animate-spin text-teal-700" /> : sheet ? <FileSpreadsheet className="h-7 w-7 text-teal-700" /> : <Upload className="h-7 w-7 text-neutral-500" />}
						{sheet ? (
							<p className="text-sm text-neutral-800"><span className="font-medium">{fileName}</span> · {t("campaigns.file.rows", { count: sheet.rows.length })}</p>
						) : (
							<p className="text-sm text-neutral-700">{t("campaigns.file.drop")}</p>
						)}
						<input ref={fileInput} id="campaign-file" name="campaign-file" type="file" accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={onFile} aria-label={t("campaigns.file.choose")} />
						<Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>{sheet ? t("campaigns.file.replace") : t("campaigns.file.choose")}</Button>
					</div>
					{lists.length > 0 && (
						<div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
							<Label htmlFor="campaign-list">{t("campaigns.list.label")}</Label>
							<Select id="campaign-list" aria-label={t("campaigns.list.label")} containerClassName="flex h-10 w-full sm:w-72" value={listId} disabled={reading} onChange={(event) => void loadList(event.target.value)}>
								<option value="" disabled>{t("campaigns.list.choose")}</option>
								{lists.map((list) => <option key={list.id} value={list.id}>{list.name} ({list.count})</option>)}
							</Select>
						</div>
					)}
					{!sheet && (
						<div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-neutral-600">
							<span>{t("campaigns.template.label")}</span>
							<button type="button" onClick={() => downloadTemplate("xlsx")} className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"><Download className="h-4 w-4" />{t("campaigns.template.xlsx")}</button>
							<button type="button" onClick={() => downloadTemplate("csv")} className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"><Download className="h-4 w-4" />{t("campaigns.template.csv")}</button>
						</div>
					)}
					{fileError && <p role="alert" className="mt-3 text-sm text-red-700">{fileError}</p>}
					{sheet && (
						<div className="mt-4 overflow-x-auto rounded-xl border border-neutral-200">
							<table className="w-full min-w-max text-left text-xs">
								<thead className="bg-neutral-50 text-neutral-600"><tr>{sheet.columns.map((c) => <th key={c} className="px-3 py-2 font-medium">{c}</th>)}</tr></thead>
								<tbody>
									{sheet.rows.slice(0, 3).map((r, i) => (
										<tr key={i} className="border-t border-neutral-100">{sheet.columns.map((c) => <td key={c} className="max-w-[16rem] truncate px-3 py-2 text-neutral-800">{r[c]}</td>)}</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</Section>

				<Section step={2} title={t("campaigns.step.columns")} description={t("campaigns.step.columnsHint")}>
					{/* Found on their own: show what was picked, and the choices only when asked or when none works. */}
					{sheet && checked.valid > 0 && !showColumns ? (
						<div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-neutral-50 px-4 py-3 text-sm text-neutral-800">
							<Check className="h-4 w-4 shrink-0 text-teal-700" />
							<span className="min-w-0 flex-1">
								{t("campaigns.columns.detected", { email: emailColumn })}
								{nameColumn && <> · {t("campaigns.columns.detectedName", { name: nameColumn })}</>}
							</span>
							<button type="button" onClick={() => setShowColumns(true)} className="font-medium text-teal-700 hover:underline">{t("campaigns.columns.change")}</button>
						</div>
					) : (
					<div className="grid gap-4 sm:grid-cols-2">
						{([
							["campaigns.column.email", emailColumn, setEmailColumn, false],
							["campaigns.column.name", nameColumn, setNameColumn, true],
							["campaigns.column.subject", subjectColumn, setSubjectColumn, true],
							["campaigns.column.body", bodyColumn, setBodyColumn, true],
						] as [TranslationKey, string, (v: string) => void, boolean][]).map(([label, value, setValue, optional]) => (
							<div key={label} className="space-y-1.5">
								<Label htmlFor={label}>{t(label)}</Label>
								<Select id={label} containerClassName="flex h-10 w-full" value={value} onChange={(event) => setValue(event.target.value)} disabled={!sheet}>
									{optional && <option value="">{t("campaigns.column.none")}</option>}
									{columnOptions.map((c) => <option key={c} value={c}>{c}</option>)}
								</Select>
							</div>
						))}
					</div>
					)}
					{sheet && (
						<p className="mt-4 text-sm text-neutral-700">
							{t("campaigns.check.valid", { count: checked.valid })}
							{checked.invalid > 0 && <span className="text-amber-800"> · {t("campaigns.check.invalid", { count: checked.invalid })}</span>}
							{checked.duplicate > 0 && <span className="text-amber-800"> · {t("campaigns.check.duplicate", { count: checked.duplicate })}</span>}
						</p>
					)}
				</Section>

				<Section step={3} title={t("campaigns.step.message")} description={t("campaigns.step.messageHint")}>
					<CampaignAiWriter
						columns={sheet?.columns ?? []}
						sample={sheet?.rows.find((_row, index) => checked.status[index] === "ok")}
						senderName={senderOptions.find((o) => o.value === sender)?.displayName ?? ""}
						designed={designed}
						onWritten={applyAi}
						canUndo={!!beforeAi}
						onUndo={undoAi}
					/>
					<div className="grid gap-4 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="campaign-name">{t("campaigns.field.name")}</Label>
							<Input id="campaign-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={200} />
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="campaign-from">{t("campaigns.field.from")}</Label>
							<Select id="campaign-from" containerClassName="flex h-10 w-full" value={sender} onChange={(event) => setSender(event.target.value)}>
								{senderOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
							</Select>
						</div>
					</div>
					<div className="mt-4 space-y-1.5">
						<Label htmlFor="campaign-subject">{t("campaigns.field.subject")}</Label>
						<Input id="campaign-subject" ref={subjectRef} value={subject} onFocus={() => setLastFocus("subject")} onChange={(event) => setSubject(event.target.value)} maxLength={998} placeholder={subjectColumn ? t("campaigns.field.fromColumn", { column: subjectColumn }) : t("campaigns.field.subjectPlaceholder")} />
					</div>
					<div className="mt-4 space-y-1.5">
						<Label htmlFor="campaign-body">{t("campaigns.field.body")}</Label>
						<Textarea id="campaign-body" ref={bodyRef} value={body} onFocus={() => setLastFocus("body")} onChange={(event) => setBody(event.target.value)} rows={10} placeholder={bodyColumn ? t("campaigns.field.fromColumn", { column: bodyColumn }) : t("campaigns.field.bodyPlaceholder")} />
						<p className="text-xs text-neutral-500">{t("campaigns.design.boldTip")}</p>
					</div>
					{sheet && (
						<div className="mt-3">
							<p className="mb-2 text-xs text-neutral-600">{t("campaigns.field.insert")}</p>
							<div className="flex flex-wrap gap-1.5">
								{sheet.columns.filter((c) => c !== subjectColumn && c !== bodyColumn).map((c) => (
									<button key={c} type="button" onClick={() => insertField(c)} className="rounded-full border border-neutral-300 px-2.5 py-1 text-xs text-neutral-800 hover:border-teal-600 hover:bg-teal-50">{`{{${c}}}`}</button>
								))}
							</div>
							<p className="mt-2 text-xs text-neutral-500">{t("campaigns.field.fallbackTip")}</p>
						</div>
					)}
					{unknownFields.length > 0 && (
						<p className="mt-3 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{t("campaigns.field.unknown", { fields: unknownFields.join(", ") })}</p>
					)}
					{tips.length > 0 && (
						<ul aria-label={t("campaigns.tip.title")} className="mt-3 space-y-1.5 rounded-xl bg-neutral-50 px-3 py-2.5 text-sm text-neutral-700">
							{tips.map((tip) => (
								<li key={tip.kind} className="flex items-start gap-2">
									<Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
									<span className="flex-1">{tipText(tip, t)}</span>
									{tip.kind === "personal" && (
										<button type="button" onClick={() => setBody((current) => `${greetingLine(tip.column, t("campaigns.tip.greetingWord"), t("campaigns.tip.greetingFallback"))}\n\n${current.trimStart()}`)} className="shrink-0 font-medium text-teal-700 hover:underline">{t("campaigns.tip.addGreeting")}</button>
									)}
								</li>
							))}
						</ul>
					)}
					<fieldset className="mt-5">
						<legend className="mb-2 text-sm font-medium text-neutral-800">{t("campaigns.design.title")}</legend>
						<div className="grid gap-2 sm:grid-cols-2" role="radiogroup">
							{(["plain", "designed"] as const).map((style) => (
								<button
									key={style}
									type="button"
									role="radio"
									aria-checked={design.style === style}
									onClick={() => updateDesign({ style })}
									className={cn("rounded-xl border px-4 py-3 text-left transition-colors", design.style === style ? "border-neutral-900 bg-neutral-50 ring-1 ring-neutral-900" : "border-neutral-300 hover:border-neutral-500")}
								>
									<span className="block text-sm font-medium text-neutral-900">{t(style === "plain" ? "campaigns.design.plain" : "campaigns.design.designed")}</span>
									<span className="mt-0.5 block text-xs text-neutral-600">{t(style === "plain" ? "campaigns.design.plainHint" : "campaigns.design.designedHint")}</span>
								</button>
							))}
						</div>
					</fieldset>
					{designed && (
						<div className="mt-4 grid gap-4 rounded-xl border border-neutral-200 p-4 sm:grid-cols-2">
							<div className="flex items-start justify-between gap-4 sm:col-span-2">
								<div><p className="text-sm font-medium text-neutral-800">{t("campaigns.design.logo")}</p><p className="text-xs text-neutral-500">{t("campaigns.design.logoHint")}</p></div>
								<Switch checked={design.logo} onCheckedChange={(logo) => updateDesign({ logo })} aria-label={t("campaigns.design.logo")} />
							</div>
							<div className="space-y-1.5 sm:col-span-2">
								<Label htmlFor="campaign-heading">{t("campaigns.design.heading")}</Label>
								<Input id="campaign-heading" ref={headingRef} value={design.heading} onFocus={() => setLastFocus("heading")} onChange={(event) => updateDesign({ heading: event.target.value })} maxLength={DESIGN_LIMITS.heading} placeholder={t("campaigns.design.headingPlaceholder")} />
							</div>
							<div className="space-y-1.5 sm:col-span-2">
								<Label htmlFor="campaign-preheader">{t("campaigns.design.preheader")}</Label>
								<Input id="campaign-preheader" value={design.preheader} onChange={(event) => updateDesign({ preheader: event.target.value })} maxLength={DESIGN_LIMITS.preheader} />
								<p className="text-xs text-neutral-500">{t("campaigns.design.preheaderHint")}</p>
							</div>
							<div className="space-y-1.5">
								<Label htmlFor="campaign-button-text">{t("campaigns.design.buttonText")}</Label>
								<Input id="campaign-button-text" value={design.buttonText} onChange={(event) => updateDesign({ buttonText: event.target.value })} maxLength={DESIGN_LIMITS.buttonText} placeholder={t("campaigns.design.buttonTextPlaceholder")} />
							</div>
							<div className="space-y-1.5">
								<Label htmlFor="campaign-button-url">{t("campaigns.design.buttonUrl")}</Label>
								<Input id="campaign-button-url" type="url" inputMode="url" value={design.buttonUrl} onChange={(event) => updateDesign({ buttonUrl: event.target.value })} maxLength={DESIGN_LIMITS.buttonUrl} placeholder="https://example.com" />
							</div>
							<div className="space-y-1.5 sm:col-span-2">
								<Label htmlFor="campaign-accent">{t("campaigns.design.color")}</Label>
								<div className="flex items-center gap-2">
									{["#111111", "#3f3f46", "#1d4ed8", "#047857", "#b91c1c"].map((color) => (
										<button key={color} type="button" onClick={() => updateDesign({ accent: color })} aria-label={color} aria-pressed={design.accent === color} className={cn("h-7 w-7 rounded-full border", design.accent === color ? "ring-2 ring-neutral-900 ring-offset-2" : "border-neutral-300")} style={{ backgroundColor: color }} />
									))}
									<input id="campaign-accent" type="color" value={design.accent} onChange={(event) => updateDesign({ accent: event.target.value.toLowerCase() })} className="h-8 w-10 cursor-pointer rounded border border-neutral-300 bg-transparent p-0.5" />
									<span className="font-mono text-xs text-neutral-600">{design.accent}</span>
								</div>
							</div>
							<div className="space-y-1.5 sm:col-span-2">
								<Label htmlFor="campaign-footer">{t("campaigns.design.footer")}</Label>
								<Textarea id="campaign-footer" value={design.footer} onChange={(event) => updateDesign({ footer: event.target.value })} rows={2} maxLength={DESIGN_LIMITS.footer} placeholder={t("campaigns.design.footerPlaceholder")} />
								<p className="text-xs text-neutral-500">{t("campaigns.design.footerHint")}</p>
							</div>
						</div>
					)}
					{preview && (
						<div className="mt-5 rounded-xl border border-neutral-200">
							<div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 px-4 py-2.5">
								<span className="text-sm font-medium text-neutral-800">{t("campaigns.preview.title", { row: previewIndex + 1, total: sheet?.rows.length ?? 0 })}</span>
								<div className="flex gap-1.5">
									<Button type="button" variant="outline" size="sm" disabled={previewIndex === 0} onClick={() => setPreviewIndex((i) => Math.max(0, i - 1))}>{t("campaigns.preview.previous")}</Button>
									<Button type="button" variant="outline" size="sm" disabled={!sheet || previewIndex >= sheet.rows.length - 1} onClick={() => setPreviewIndex((i) => i + 1)}>{t("campaigns.preview.next")}</Button>
								</div>
							</div>
							{previewStatus !== "ok" && (
								<p className="flex items-start gap-2 border-b border-neutral-200 bg-amber-50 px-4 py-2 text-sm text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{t(previewStatus === "invalid" ? "campaigns.preview.skipInvalid" : "campaigns.preview.skipDuplicate")}</p>
							)}
							<div className="space-y-1 px-4 py-3 text-sm">
								<p className="text-neutral-600">{t("campaigns.preview.to")} <span className="text-neutral-900">{cleanEmail(row[emailColumn] ?? "") || "—"}</span></p>
								<p className="text-neutral-600">{t("campaigns.preview.subject")} <span className="font-medium text-neutral-900">{preview.subject || "—"}</span></p>
							</div>
							{designed ? (
								<iframe
									title={t("campaigns.design.previewFrame")}
									srcDoc={preview.html}
									// No scripts run; same origin only so the frame can be sized to the email.
									sandbox="allow-same-origin"
									className="block w-full rounded-b-xl border-t border-neutral-100 bg-[#f4f4f5]"
									style={{ height: previewHeight }}
									onLoad={(event) => {
										const height = event.currentTarget.contentDocument?.documentElement.scrollHeight;
										if (height) setPreviewHeight(Math.min(1600, height + 4));
									}}
								/>
							) : (
								<div className="border-t border-neutral-100 px-4 py-3 text-sm leading-relaxed text-neutral-900 [&_a]:text-teal-700 [&_a]:underline" dangerouslySetInnerHTML={{ __html: preview.html }} />
							)}
						</div>
					)}
				</Section>

				<Section step={4} title={t("campaigns.step.sending")} description={t("campaigns.step.sendingHint")}>
					<div className="grid gap-4 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="campaign-start">{t("campaigns.send.start")}</Label>
							<Select id="campaign-start" containerClassName="flex h-10 w-full" value={startMode} onChange={(event) => setStartMode(event.target.value as "now" | "later")}>
								<option value="now">{t("campaigns.send.startNow")}</option>
								<option value="later">{t("campaigns.send.startLater")}</option>
							</Select>
						</div>
						{startMode === "later" && (
							<div className="space-y-1.5">
								<Label htmlFor="campaign-start-at">{t("campaigns.send.startAt")}</Label>
								<Input id="campaign-start-at" type="datetime-local" value={startLocal} onChange={(event) => setStartLocal(event.target.value)} />
							</div>
						)}
					</div>
					<fieldset className="mt-5">
						<legend className="mb-2 text-sm font-medium text-neutral-800">{t("campaigns.pace.title")}</legend>
						<div className="grid gap-2 sm:grid-cols-2" role="radiogroup">
							{PACE_ORDER.map((option) => {
								const selected = option === "custom" ? showPaceFields : !customPace && pace === option;
								return (
									<button
										key={option}
										type="button"
										role="radio"
										aria-checked={selected}
										onClick={() => {
											if (option === "custom") { setCustomPace(true); return; }
											setCustomPace(false);
											updateSchedule(PACES[option]);
										}}
										className={cn("rounded-xl border px-4 py-3 text-left transition-colors", selected ? "border-teal-700 bg-teal-50 ring-1 ring-teal-700" : "border-neutral-300 hover:border-neutral-500")}
									>
										<span className="block text-sm font-medium text-neutral-900">{t(PACE_LABELS[option])}</span>
										<span className="mt-0.5 block text-xs text-neutral-600">{t(PACE_HINTS[option])}</span>
									</button>
								);
							})}
						</div>
					</fieldset>
					{showPaceFields && (
						<div className="mt-4 grid gap-4 sm:grid-cols-2">
							<div className="space-y-1.5">
								<Label htmlFor="campaign-daily">{t("campaigns.send.dailyLimit")}</Label>
								<Input id="campaign-daily" type="number" min={1} max={SCHEDULE_LIMITS.maxDailyLimit} value={schedule.dailyLimit} onChange={(event) => updateSchedule({ dailyLimit: Math.max(1, Math.min(SCHEDULE_LIMITS.maxDailyLimit, Number(event.target.value) || 1)) })} />
								<p className="text-xs text-neutral-500">{t("campaigns.send.dailyLimitHint")}</p>
							</div>
							<div className="space-y-1.5">
								<Label id="campaign-gap">{t("campaigns.send.gap")}</Label>
								<div role="group" aria-labelledby="campaign-gap" className="flex items-center gap-2">
									<Input aria-label={t("campaigns.send.gapMin")} type="number" min={SCHEDULE_LIMITS.minGapSeconds} value={schedule.minGapSeconds} onChange={(event) => updateSchedule({ minGapSeconds: Math.max(SCHEDULE_LIMITS.minGapSeconds, Number(event.target.value) || SCHEDULE_LIMITS.minGapSeconds) })} />
									<span className="text-sm text-neutral-600">–</span>
									<Input aria-label={t("campaigns.send.gapMax")} type="number" min={schedule.minGapSeconds} value={schedule.maxGapSeconds} onChange={(event) => updateSchedule({ maxGapSeconds: Math.max(schedule.minGapSeconds, Number(event.target.value) || schedule.minGapSeconds) })} />
									<span className="shrink-0 text-sm text-neutral-600">{t("campaigns.send.seconds")}</span>
								</div>
								<p className="text-xs text-neutral-500">{t("campaigns.send.gapHint")}</p>
							</div>
						</div>
					)}
					<div className="mt-5 grid gap-4 sm:grid-cols-2">
						<fieldset>
							<legend className="mb-2 text-sm font-medium text-neutral-800">{t("campaigns.send.days")}</legend>
							<div className="flex flex-wrap gap-1.5">
								{DAY_ORDER.map((day) => {
									const on = schedule.days.includes(day);
									return (
										<button key={day} type="button" aria-pressed={on} onClick={() => updateSchedule({ days: on ? schedule.days.filter((d) => d !== day) : [...schedule.days, day].sort() })}
											className={cn("min-w-12 rounded-full border px-3 py-1.5 text-sm", on ? "border-teal-700 bg-teal-700 text-white" : "border-neutral-300 text-neutral-700 hover:bg-neutral-50")}>
											{t(DAY_KEYS[day])}
										</button>
									);
								})}
							</div>
						</fieldset>
						<div className="space-y-1.5">
							<Label id="campaign-hours">{t("campaigns.send.hours")}</Label>
							<div role="group" aria-labelledby="campaign-hours" className="flex items-center gap-2">
								<Input aria-label={t("campaigns.send.hoursFrom")} type="time" value={schedule.windowStart} onChange={(event) => updateSchedule({ windowStart: event.target.value || "00:00" })} />
								<span className="text-sm text-neutral-600">–</span>
								<Input aria-label={t("campaigns.send.hoursTo")} type="time" value={schedule.windowEnd} onChange={(event) => updateSchedule({ windowEnd: event.target.value || "00:00" })} />
							</div>
						</div>
					</div>
					{/* Sensible defaults the sender rarely changes: their time zone, an unsubscribe link, no tracking. */}
					<details className="group mt-5 rounded-xl border border-neutral-200">
						<summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium text-neutral-800 [&::-webkit-details-marker]:hidden">
							{t("campaigns.more")}
							<ChevronDown className="h-4 w-4 text-neutral-500 transition-transform group-open:rotate-180" />
						</summary>
						<div className="space-y-4 border-t border-neutral-200 px-4 py-4">
							<div className="space-y-1.5">
								<Label htmlFor="campaign-tz">{t("campaigns.send.timeZone")}</Label>
								<Select id="campaign-tz" containerClassName="flex h-10 w-full" value={schedule.timeZone} onChange={(event) => updateSchedule({ timeZone: event.target.value })}>
									{zones.map((zone) => <option key={zone} value={zone}>{zone.replace(/_/g, " ")}</option>)}
								</Select>
							</div>
							{([
								[unsubscribeLink, setUnsubscribeLink, "campaigns.send.unsubscribe", "campaigns.send.unsubscribeHint"],
								[trackOpens, setTrackOpens, "campaigns.send.trackOpens", "campaigns.send.trackOpensHint"],
							] as [boolean, (v: boolean) => void, TranslationKey, TranslationKey][]).map(([value, setValue, label, hint]) => (
								<div key={label} className="flex items-start justify-between gap-4">
									<div><p className="text-sm font-medium text-neutral-800">{t(label)}</p><p className="text-xs text-neutral-500">{t(hint)}</p></div>
									<Switch checked={value} onCheckedChange={setValue} aria-label={t(label)} />
								</div>
							))}
							<div className="flex items-start justify-between gap-4">
								<div><Label htmlFor="campaign-stop" className="text-sm font-medium text-neutral-800">{t("campaigns.send.stopAfter")}</Label><p className="text-xs text-neutral-500">{t("campaigns.send.stopAfterHint")}</p></div>
								<Input id="campaign-stop" type="number" min={0} max={100} className="w-20" value={stopAfterFailures} onChange={(event) => setStopAfterFailures(Math.max(0, Math.min(100, Number(event.target.value) || 0)))} />
							</div>
						</div>
					</details>
					{!unsubscribeLink && <p className="mt-4 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{t("campaigns.send.unsubscribeWarning")}</p>}
				</Section>

				<section className="rounded-2xl bg-neutral-50 p-5 md:p-6">
					<h2 className="font-semibold text-neutral-900">{t("campaigns.review.title")}</h2>
					{sheet && checked.valid > 0 && <p className="mt-1 text-sm text-neutral-700">{t("campaigns.review.summary", { count: checked.valid, days, limit: schedule.dailyLimit })}</p>}
					{sheet && checked.valid > 0 && firstSendText && <p className="mt-1 text-sm text-neutral-700">{t("campaigns.review.firstEmail", { time: firstSendText, zone: schedule.timeZone.replace(/_/g, " ") })}</p>}
					{problems.length > 0 && (
						<ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-neutral-700">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
					)}
					{submitError && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{submitError}</p>}
					<div className="mt-4 flex flex-wrap gap-2">
						<Button type="button" disabled={!!problems.length || !!saving} onClick={() => void save("start")}>
							{saving === "start" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{startMode === "later" ? t("campaigns.review.schedule") : t("campaigns.review.start")}
						</Button>
						<Button type="button" variant="outline" disabled={!!problems.length || !!saving} onClick={() => void save("draft")}>
							{saving === "draft" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("campaigns.review.draft")}
						</Button>
						<Button type="button" variant="outline" disabled={!!problems.length || !!saving} onClick={() => void save("test")}>
							{saving === "test" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}{t("campaigns.review.test")}
						</Button>
					</div>
					<p className="mt-3 text-xs text-neutral-500">{t("campaigns.review.consent")}</p>
				</section>
			</div>
		</div>
	);
}
