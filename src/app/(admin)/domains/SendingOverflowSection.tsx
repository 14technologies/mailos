"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ArrowDown, ArrowUp, Check, LoaderCircle } from "@/components/icons";
import { requestJson } from "./api";

type ProviderId = "mailjet" | "brevo" | "smtp2go" | "mailtrap" | "mailgun" | "maileroo";
type DomainStatus = { domain: string; ready: boolean; dnsManaged: boolean; records: { type: string; name: string; value: string }[]; error?: string };
type ProviderView = { id: ProviderId; enabled: boolean; dailyLimit: number; monthlyLimit: number; configured: boolean; keyEnding: string | null; setup: { checkedAt: string; domains: DomainStatus[] } | null };
type OverflowView = {
	enabled: boolean;
	primaryDailyLimit: number;
	primaryProviders: string[];
	providers: ProviderView[];
	usage: Record<string, { sent: number; exhausted: boolean; sentMonth?: number }>;
};
type Draft = ProviderView & { apiKey: string; secretKey: string; clearKeys: boolean; editing: boolean };

const NAMES: Record<string, string> = { resend: "Resend", cloudflare: "Cloudflare", ses: "Amazon SES", mailjet: "Mailjet", brevo: "Brevo", smtp2go: "SMTP2GO", mailtrap: "Mailtrap", mailgun: "Mailgun", maileroo: "Maileroo" };
const LINKS: Record<ProviderId, { signUp: string; keys: string }> = {
	mailjet: { signUp: "https://app.mailjet.com/signup", keys: "https://app.mailjet.com/account/apikeys" },
	brevo: { signUp: "https://onboarding.brevo.com/account/register", keys: "https://app.brevo.com/settings/keys/api" },
	smtp2go: { signUp: "https://www.smtp2go.com/pricing/", keys: "https://app.smtp2go.com/sending/apikeys/" },
	mailtrap: { signUp: "https://mailtrap.io/register/signup", keys: "https://mailtrap.io/settings/api-tokens" },
	mailgun: { signUp: "https://signup.mailgun.com/new/signup", keys: "https://app.mailgun.com/settings/api_security" },
	maileroo: { signUp: "https://app.maileroo.com/account/sign-up", keys: "https://app.maileroo.com/" },
};
const HINTS = {
	mailjet: "overflow.mailjetHint", brevo: "overflow.brevoHint", smtp2go: "overflow.smtp2goHint",
	mailtrap: "overflow.mailtrapHint", mailgun: "overflow.mailgunHint", maileroo: "overflow.mailerooHint",
} as const satisfies Record<ProviderId, string>;
/** Maileroo's sending key belongs to a domain added in Maileroo, so MailOS has nothing to set up. */
const NO_SETUP: ProviderId[] = ["maileroo"];

/**
 * Overflow sending. The administrator only creates a free account and pastes its key: MailOS then
 * registers each sending domain with the service, publishes its DNS records on Cloudflare, keeps
 * checking until the service accepts the domain, and starts using it once the domain's own service
 * reaches its daily limit. Only the primary administrator sees this card.
 */
export default function SendingOverflowSection() {
	const { t } = useLanguage();
	const [view, setView] = useState<OverflowView | null>(null);
	const [enabled, setEnabled] = useState(false);
	const [primaryLimit, setPrimaryLimit] = useState("100");
	const [drafts, setDrafts] = useState<Draft[]>([]);
	const [busy, setBusy] = useState<string | null>(null);
	const [message, setMessage] = useState<{ ok: boolean; text: string; scope: string } | null>(null);

	function load(data: OverflowView) {
		setView(data);
		setEnabled(data.enabled);
		setPrimaryLimit(String(data.primaryDailyLimit));
		setDrafts(data.providers.map((p) => ({ ...p, apiKey: "", secretKey: "", clearKeys: false, editing: !p.configured })));
	}

	useEffect(() => {
		let active = true;
		requestJson<OverflowView>("/api/admin/sending-overflow", "GET")
			.then((data) => { if (active) load(data); })
			.catch(() => undefined); // Not the primary administrator, or an older server: no card.
		return () => { active = false; };
	}, []);

	if (!view) return null;

	const update = (id: ProviderId, patch: Partial<Draft>) => setDrafts((list) => list.map((d) => (d.id === id ? { ...d, ...patch } : d)));
	const move = (index: number, by: number) => setDrafts((list) => {
		const next = [...list];
		const [item] = next.splice(index, 1);
		next.splice(index + by, 0, item);
		return next;
	});
	const toNumber = (value: string | number) => Math.max(0, Math.min(1_000_000, Math.floor(Number(value) || 0)));
	const primaryName = view.primaryProviders.map((p) => NAMES[p] ?? p).join(", ") || NAMES.resend;
	const sentFor = (key: string) => view.usage[key]?.sent ?? 0;
	const primarySent = view.primaryProviders.reduce((sum, p) => sum + sentFor(p), 0);
	const usable = drafts.filter((d) => d.enabled && d.configured);
	const total = toNumber(primaryLimit) && usable.every((d) => d.dailyLimit)
		? toNumber(primaryLimit) + usable.reduce((sum, d) => sum + d.dailyLimit, 0)
		: 0;

	async function run(key: string, action: () => Promise<OverflowView>, done?: string) {
		setBusy(key);
		setMessage(null);
		try {
			load(await action());
			if (done) setMessage({ ok: true, text: done, scope: key });
		} catch (error) {
			setMessage({ ok: false, text: error instanceof Error ? error.message : t("domains.requestFailed"), scope: key });
		} finally {
			setBusy(null);
		}
	}

	const save = (key: string, list = drafts, on = enabled) => run(key, () => requestJson<OverflowView>("/api/admin/sending-overflow", "PUT", {
		enabled: on,
		primaryDailyLimit: toNumber(primaryLimit),
		providers: list.map((d) => ({
			id: d.id,
			enabled: d.enabled,
			dailyLimit: toNumber(d.dailyLimit),
			monthlyLimit: toNumber(d.monthlyLimit),
			...(d.apiKey.trim() ? { apiKey: d.apiKey.trim() } : {}),
			...(d.id === "mailjet" && d.secretKey.trim() ? { secretKey: d.secretKey.trim() } : {}),
			...(d.clearKeys ? { clearKeys: true } : {}),
		})),
	}), t("overflow.saved"));
	const check = (id: ProviderId) => run(`check-${id}`, () => requestJson<OverflowView>("/api/admin/sending-overflow", "POST", { id }));

	return (
		<section className="mt-8 space-y-3" aria-labelledby="overflow-title">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0">
					<h2 id="overflow-title" className="text-base font-semibold text-neutral-900">{t("overflow.title")}</h2>
					<p className="mt-0.5 max-w-2xl text-sm text-neutral-500">{t("overflow.description")}</p>
				</div>
				<label className="flex items-center gap-2 text-sm font-medium text-neutral-800">
					<Switch checked={enabled} disabled={!!busy} onCheckedChange={(value) => { setEnabled(value); void save("switch", drafts, value); }} aria-label={t("overflow.enable")} />
					{t("overflow.enable")}
				</label>
			</div>

			<ol className="flex flex-wrap gap-x-6 gap-y-1 rounded-xl bg-neutral-100 px-4 py-3 text-sm text-neutral-700">
				<li><span className="font-semibold">1.</span> {t("overflow.step1")}</li>
				<li><span className="font-semibold">2.</span> {t("overflow.step2")}</li>
				<li><span className="font-semibold">3.</span> {t("overflow.step3")}</li>
			</ol>

			<ul className="space-y-2">
				{drafts.map((draft) => {
					const domains = draft.setup?.domains ?? [];
					const allReady = draft.configured && (NO_SETUP.includes(draft.id) || (domains.length > 0 && domains.every((d) => d.ready)));
					const showForm = draft.editing || draft.clearKeys;
					const canConnect = !!draft.apiKey.trim() && (draft.id !== "mailjet" || !!draft.secretKey.trim());
					return (
						<li key={draft.id} className="space-y-3 rounded-xl bg-white px-4 py-3 text-sm">
							<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
								<span className="font-medium text-neutral-900">{NAMES[draft.id]}</span>
								<StatusPill draft={draft} allReady={allReady} t={t} />
								{draft.configured && <span className="text-xs text-neutral-500">{view.usage[draft.id]?.exhausted ? t("overflow.full") : t("overflow.sentToday", { count: sentFor(draft.id) })}{draft.monthlyLimit > 0 && ` · ${t("overflow.sentMonth", { count: view.usage[draft.id]?.sentMonth ?? 0, limit: draft.monthlyLimit })}`}</span>}
							</div>
							<p className="text-xs text-neutral-500">{t(HINTS[draft.id])}</p>

							{showForm ? (
								<form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (canConnect) void save(`connect-${draft.id}`); }}>
									<p className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium">
										<a className="text-neutral-900 underline underline-offset-2" href={LINKS[draft.id].signUp} target="_blank" rel="noopener noreferrer">{t("overflow.signUp")}</a>
										<a className="text-neutral-900 underline underline-offset-2" href={LINKS[draft.id].keys} target="_blank" rel="noopener noreferrer">{t("overflow.openKeys")}</a>
									</p>
									<div className="flex flex-wrap gap-2">
										<Input type="password" autoComplete="off" aria-label={`${NAMES[draft.id]} ${t("overflow.apiKey")}`} placeholder={t("overflow.apiKey")} value={draft.apiKey} onChange={(event) => update(draft.id, { apiKey: event.target.value, clearKeys: false })} className="max-w-[16rem] bg-white" />
										{draft.id === "mailjet" && (
											<Input type="password" autoComplete="off" aria-label={`Mailjet ${t("overflow.secretKey")}`} placeholder={t("overflow.secretKey")} value={draft.secretKey} onChange={(event) => update(draft.id, { secretKey: event.target.value, clearKeys: false })} className="max-w-[16rem] bg-white" />
										)}
										<Button type="submit" size="sm" disabled={!canConnect || !!busy}>
											{busy === `connect-${draft.id}` ? <><LoaderCircle className="h-4 w-4 animate-spin" />{t("overflow.connecting")}</> : t("overflow.connect")}
										</Button>
										{draft.configured && (
											<Button type="button" size="sm" variant="outline" onClick={() => update(draft.id, { editing: false, clearKeys: false, apiKey: "", secretKey: "" })}>{t("common.cancel")}</Button>
										)}
									</div>
									{draft.clearKeys && <p className="text-xs text-red-700">{t("overflow.removeOnSave")}</p>}
								</form>
							) : (
								<div className="flex flex-wrap items-center gap-2 text-xs text-neutral-600">
									{t("overflow.keySaved", { ending: draft.keyEnding ?? "" })}
									{!allReady && <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => void check(draft.id)}>{busy === `check-${draft.id}` ? t("domains.checking") : t("overflow.checkNow")}</Button>}
									<Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => update(draft.id, { editing: true })}>{t("overflow.replaceKey")}</Button>
									<Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => {
										const list = drafts.map((d) => (d.id === draft.id ? { ...d, clearKeys: true, enabled: false } : d));
										setDrafts(list);
										void save(`remove-${draft.id}`, list);
									}}>{t("overflow.removeKey")}</Button>
								</div>
							)}

							{message && message.scope.endsWith(`-${draft.id}`) && <p role="status" className={`text-xs ${message.ok ? "text-green-700" : "text-red-700"}`}>{message.text}</p>}
							{draft.configured && domains.length > 0 && (
								<ul className="space-y-1.5">
									{domains.map((domain) => (
										<li key={domain.domain} className="text-xs">
											<span className="flex flex-wrap items-center gap-2">
												{domain.ready ? <Check className="h-4 w-4 text-green-700" /> : <LoaderCircle className="h-4 w-4 text-neutral-400" />}
												<span className="font-medium text-neutral-800">{domain.domain}</span>
												<span className="text-neutral-500">{domain.ready ? t("overflow.domainReady") : domain.error ?? (domain.dnsManaged ? t("overflow.domainWaiting") : t("overflow.domainManual"))}</span>
											</span>
											{!domain.ready && !domain.dnsManaged && domain.records.length > 0 && (
												<span className="mt-1 block overflow-x-auto rounded-lg bg-neutral-50 p-2 font-mono text-[11px] text-neutral-700">
													{domain.records.map((record) => <span key={`${record.type}${record.name}`} className="block whitespace-nowrap">{record.type} {record.name} {record.value}</span>)}
												</span>
											)}
										</li>
									))}
								</ul>
							)}
						</li>
					);
				})}
			</ul>

			<details className="rounded-xl bg-white px-4 py-3 text-sm">
				<summary className="cursor-pointer font-medium text-neutral-800">{t("overflow.advanced")}</summary>
				<ol className="mt-3 space-y-2">
					<li className="flex flex-wrap items-end justify-between gap-3">
						<span className="min-w-0">
							<span className="block font-medium text-neutral-900">1. {primaryName}</span>
							<span className="block text-xs text-neutral-500">{t("overflow.primaryHint")} {t("overflow.sentToday", { count: primarySent })}</span>
						</span>
						<LimitField label={t("overflow.dailyLimit")} value={primaryLimit} onChange={setPrimaryLimit} />
					</li>
					{drafts.map((draft, index) => (
						<li key={draft.id} className="flex flex-wrap items-end justify-between gap-3">
							<span className="flex items-center gap-3">
								<Switch checked={draft.enabled} onCheckedChange={(value) => update(draft.id, { enabled: value })} aria-label={NAMES[draft.id]} />
								<span className="font-medium text-neutral-900">{index + 2}. {NAMES[draft.id]}</span>
							</span>
							<span className="flex items-end gap-2">
								<LimitField label={t("overflow.dailyLimit")} value={String(draft.dailyLimit)} onChange={(value) => update(draft.id, { dailyLimit: toNumber(value) })} />
								<LimitField label={t("overflow.monthlyLimit")} value={String(draft.monthlyLimit)} onChange={(value) => update(draft.id, { monthlyLimit: toNumber(value) })} />
								<Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={index === 0} aria-label={t("overflow.moveUp")} onClick={() => move(index, -1)}><ArrowUp className="h-4 w-4" /></Button>
								<Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={index === drafts.length - 1} aria-label={t("overflow.moveDown")} onClick={() => move(index, 1)}><ArrowDown className="h-4 w-4" /></Button>
							</span>
						</li>
					))}
				</ol>
				<Button type="button" size="sm" className="mt-3" disabled={!!busy} onClick={() => void save("advanced")}>{busy === "advanced" ? t("domains.checking") : t("overflow.save")}</Button>
			</details>

			<div className="flex flex-wrap items-center gap-3 text-sm">
				{enabled && total > 0 && <span className="text-neutral-600">{t("overflow.total", { count: total })}</span>}
				{message && !message.scope.includes("-") && <span role="status" className={message.ok ? "text-green-700" : "text-red-700"}>{message.text}</span>}
			</div>
		</section>
	);
}

function StatusPill({ draft, allReady, t }: { draft: Draft; allReady: boolean; t: ReturnType<typeof useLanguage>["t"] }) {
	if (!draft.configured) return <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600">{t("overflow.notConnected")}</span>;
	if (!draft.enabled) return <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600">{t("overflow.off")}</span>;
	if (allReady) return <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-800">{t("overflow.ready")}</span>;
	return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">{t("overflow.settingUp")}</span>;
}

function LimitField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
	return (
		<label className="flex flex-col gap-1 text-xs text-neutral-500">
			{label}
			<Input type="number" inputMode="numeric" min={0} max={1000000} value={value} onChange={(event) => onChange(event.target.value)} className="h-8 w-24 bg-white" />
		</label>
	);
}
