"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, KeyRound, AlertTriangle } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import type { PlanUsage } from "@/lib/licenses/types";
import { DeactivateDialog } from "./deactivate-dialog";
import { PlanUsageCard } from "./plan-usage";
import type { LicenseView } from "./types";
import { formatLicenseDate, formatLicensePlan, hasPaidLicense, licenseNotices, licenseSite, loadLicense, runLicenseAction } from "./utils";

export function LicenseActivation() {
	const { t } = useLanguage();
	const [license, setLicense] = useState<LicenseView | null>(null);
	const [usage, setUsage] = useState<PlanUsage | null>(null);
	const [licenseKey, setLicenseKey] = useState("");
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);
	const [status, setStatus] = useState<{ text: string; failed: boolean } | null>(null);

	async function reload() {
		const next = await loadLicense();
		setLicense(next.license);
		setUsage(next.usage);
	}

	useEffect(() => {
		reload()
			.catch((error) => setStatus({ text: error instanceof Error ? error.message : t("licenses.loadFailed"), failed: true }))
			.finally(() => setLoading(false));
	}, []);

	const paid = !!license && hasPaidLicense(license);

	async function submit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!licenseKey.trim() && !license?.keySaved) {
			setStatus({ text: t("licenses.enterKey"), failed: true });
			return;
		}
		setBusy(true);
		setStatus(null);
		try {
			const next = await runLicenseAction(paid ? "validate" : "activate", licenseKey);
			setLicenseKey("");
			setStatus({ text: next.active ? t(paid ? "licenses.checked" : "licenses.activated") : t("licenses.checkedEnded"), failed: !next.active });
		} catch (error) {
			setStatus({ text: error instanceof Error ? error.message : t("licenses.requestFailed"), failed: true });
		}
		// A failed check can change the state too (a suspended license); keep the last view if this read fails.
		await reload().catch(() => undefined);
		setBusy(false);
	}

	if (loading) return <Skeleton className="h-64 w-full rounded-3xl" />;
	if (!license) return status && <p role="alert" className="text-sm text-red-700">{status.text}</p>;

	const notices = licenseNotices(license, t);
	const warning = notices.some((notice) => notice.tone === "warning");
	const Icon = !paid ? KeyRound : warning ? AlertTriangle : CheckCircle2;
	const checkedAt = formatLicenseDate(license.validatedAt);

	return (
		<>
			<Card className="rounded-3xl border-0 bg-white p-6">
				<CardContent className="flex flex-col gap-4 sm:flex-row">
					<span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${!paid ? "bg-blue-100 text-blue-700" : warning ? "bg-amber-100 text-amber-800" : "bg-green-100 text-green-700"}`}>
						<Icon className="h-6 w-6" />
					</span>
					<div className="min-w-0 flex-1 space-y-4">
						<div className="space-y-2">
							<CardTitle>{t("licenses.yourPlan", { plan: formatLicensePlan(license.plan, t) })}</CardTitle>
							{notices.map((notice) => notice.tone === "ok"
								? <p key={notice.text} className="text-sm font-medium text-neutral-700">{notice.text}</p>
								: <p key={notice.text} className="rounded-2xl bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-800">{notice.text}</p>)}
							{paid && licenseSite(license) && (
								<p className="break-words text-sm text-neutral-500">
									{t("licenses.registeredTo", { site: licenseSite(license) })}{checkedAt && ` ${t("licenses.lastChecked", { date: checkedAt })}`}
								</p>
							)}
							{!paid && <p className="text-sm text-neutral-500">{t("licenses.activateHint")}</p>}
						</div>
						<form onSubmit={submit} className="space-y-3">
							<div className="space-y-2">
								<Label htmlFor="licenseKey">{t("licenses.licenseKey")}</Label>
								<Input
									id="licenseKey"
									type="password"
									autoComplete="off"
									className="max-md:h-11"
									value={licenseKey}
									onChange={(event) => setLicenseKey(event.target.value)}
									placeholder={t("licenses.keyPlaceholder")}
									aria-describedby={paid ? "licenseKey-hint" : undefined}
									disabled={busy}
								/>
								{paid && <p id="licenseKey-hint" className="text-sm text-neutral-500">{t(license.keySaved ? "licenses.keySavedHint" : "licenses.keyHint")}</p>}
							</div>
							{status && <p role={status.failed ? "alert" : "status"} className={`text-sm ${status.failed ? "text-red-700" : "text-green-700"}`}>{status.text}</p>}
							<div className="flex flex-wrap gap-3">
								<Button type="submit" className="max-md:h-11" disabled={busy}>
									{busy ? t("licenses.checking") : t(paid ? "licenses.check" : "licenses.activate")}
								</Button>
								{paid && <DeactivateDialog license={license} disabled={busy} onDeactivated={() => { setStatus({ text: t("licenses.deactivated"), failed: false }); void reload().catch(() => undefined); }} />}
							</div>
						</form>
					</div>
				</CardContent>
			</Card>
			{usage && <PlanUsageCard usage={usage} />}
		</>
	);
}
