"use client";

import { useState } from "react";
import { CheckCircle2, LoaderCircle, XCircle } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cloudflareTokenTemplateUrl } from "@/lib/setup/cloudflare-token-check";
import type { CloudflareTokenCheckResult } from "@/lib/setup/cloudflare-token-check";

type SaveResult = CloudflareTokenCheckResult & { saved?: boolean };

/**
 * Connects the Cloudflare account from inside MailOS: open Cloudflare's token page with the
 * permissions already ticked, paste the token, and MailOS checks and saves it. No Worker
 * settings page, no command line.
 */
export function CloudflareConnect({ onConnected }: { onConnected: () => void }) {
	const { t } = useLanguage();
	const [token, setToken] = useState("");
	const [saving, setSaving] = useState(false);
	const [result, setResult] = useState<SaveResult | null>(null);
	const [error, setError] = useState<string | null>(null);

	async function save(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setSaving(true);
		setError(null);
		try {
			const response = await fetch("/api/setup/cloudflare-token", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ token }),
			});
			const data = (await response.json().catch(() => ({}))) as SaveResult & { error?: string };
			setResult(data.checks ? data : null);
			if (data.saved) {
				setToken("");
				onConnected();
				return;
			}
			setError(data.error ?? t("setup.cf.failed"));
		} catch {
			setError(t("setup.cf.failed"));
		} finally {
			setSaving(false);
		}
	}

	return (
		<div className="space-y-4 rounded-2xl border border-neutral-200 bg-white p-4">
			<div>
				<p className="text-sm font-semibold text-neutral-900">{t("setup.cf.title")}</p>
				<p className="mt-1 text-xs leading-5 text-neutral-500">{t("setup.cf.intro")}</p>
			</div>
			<ol className="space-y-3 text-sm text-neutral-700">
				<li className="flex gap-3">
					<span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-xs font-semibold">1</span>
					<span>
						{t("setup.cf.step1")}{" "}
						<a className="font-medium text-teal-700 underline underline-offset-2" href="https://dash.cloudflare.com/sign-up" target="_blank" rel="noopener noreferrer">
							{t("setup.cf.signUp")}
						</a>
					</span>
				</li>
				<li className="flex gap-3">
					<span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-xs font-semibold">2</span>
					<span>
						{t("setup.cf.step2")}{" "}
						<a className="font-medium text-teal-700 underline underline-offset-2" href={cloudflareTokenTemplateUrl()} target="_blank" rel="noopener noreferrer">
							{t("setup.cf.createToken")}
						</a>
						<span className="mt-1 block text-xs leading-5 text-neutral-500">{t("setup.cf.step2Hint")}</span>
					</span>
				</li>
				<li className="flex gap-3">
					<span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-xs font-semibold">3</span>
					<span>{t("setup.cf.step3")}</span>
				</li>
			</ol>
			<form className="space-y-2" onSubmit={save}>
				<Label htmlFor="cf-token">{t("setup.cf.tokenLabel")}</Label>
				<div className="flex gap-2">
					<Input
						id="cf-token"
						type="password"
						autoComplete="off"
						spellCheck={false}
						value={token}
						onChange={(event) => setToken(event.target.value)}
						placeholder={t("setup.cf.tokenPlaceholder")}
						className="h-11 flex-1"
					/>
					<Button type="submit" className="h-11 rounded-full px-5" disabled={saving || token.trim().length < 20}>
						{saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : t("setup.cf.connect")}
					</Button>
				</div>
			</form>
			{result?.checks && result.checks.length > 0 && (
				<ul className="space-y-1.5" aria-label={t("setup.cf.checksLabel")}>
					{result.checks.map((check) => (
						<li key={check.key} className="flex items-start gap-2 text-xs text-neutral-600">
							{check.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-green-600" /> : <XCircle className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${check.required ? "text-red-600" : "text-amber-500"}`} />}
							<span>
								{check.permission}
								{!check.ok && !check.required ? ` (${t("setup.cf.optional")})` : ""}
							</span>
						</li>
					))}
				</ul>
			)}
			{error && (
				<p role="alert" className="rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
					{error}
				</p>
			)}
		</div>
	);
}
