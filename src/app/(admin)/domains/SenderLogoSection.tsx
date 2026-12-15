"use client";

import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { authFetch } from "@/lib/auth/client";
import { ApiError, requestJson } from "./api";
import { ROW_GRID, StatusBadge } from "./status-row";
import type { Domain } from "./types";

type SenderLogoStatus = {
	logo: { uploaded: boolean; bytes: number | null; url: string };
	certificate: { uploaded: boolean; url: string };
	dmarc: { policy: "none" | "quarantine" | "reject" | null; pct: number; record: string | null; ok: boolean; checked: boolean };
	record: { name: string; value: string; found: string[]; published: boolean; checked: boolean };
	managed: boolean;
	https: boolean;
};

const LOGO_ERRORS = {
	empty: "domains.senderLogo.error.empty",
	tooLarge: "domains.senderLogo.error.tooLarge",
	notSvg: "domains.senderLogo.error.notSvg",
	raster: "domains.senderLogo.error.raster",
	script: "domains.senderLogo.error.script",
	external: "domains.senderLogo.error.external",
	unsupported: "domains.senderLogo.error.unsupported",
	stylesheet: "domains.senderLogo.error.stylesheet",
	noSize: "domains.senderLogo.error.noSize",
	certificate: "domains.senderLogo.error.certificate",
	https: "domains.senderLogo.error.https",
	manualDns: "domains.senderLogo.error.manualDns",
} as const;

/**
 * The domain's sender logo (BIMI): upload a logo, enforce DMARC, publish the
 * record that points inboxes at the logo, and optionally add a mark
 * certificate for the inboxes that require one.
 */
export default function SenderLogoSection({ domain }: { domain: Domain }) {
	const { t } = useLanguage();
	const [status, setStatus] = useState<SenderLogoStatus | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [version, setVersion] = useState(0);
	const [copied, setCopied] = useState(false);
	const logoInput = useRef<HTMLInputElement>(null);
	const certificateInput = useRef<HTMLInputElement>(null);
	const endpoint = `/api/domains/${domain.id}/sender-logo`;

	useEffect(() => {
		let active = true;
		requestJson<SenderLogoStatus>(endpoint, "GET")
			.then((data) => { if (active) setStatus(data); })
			.catch(() => { if (active) setStatus(null); });
		return () => { active = false; };
	}, [endpoint]);

	function showError(err: unknown) {
		const code = err instanceof ApiError ? (err.data as { code?: string } | null)?.code : undefined;
		setError(code && code in LOGO_ERRORS ? t(LOGO_ERRORS[code as keyof typeof LOGO_ERRORS]) : err instanceof Error ? err.message : t("domains.requestFailed"));
	}

	async function run(action: () => Promise<SenderLogoStatus>) {
		setBusy(true);
		setError("");
		try {
			setStatus(await action());
			setVersion((value) => value + 1);
		} catch (err) {
			showError(err);
		} finally {
			setBusy(false);
		}
	}

	async function upload(field: "logo" | "certificate", file: File | undefined) {
		if (!file) return;
		await run(async () => {
			const form = new FormData();
			form.set(field, file);
			if (field === "logo") form.set("name", domain.hostname);
			const response = await authFetch(endpoint, { method: "POST", body: form, cache: "no-store" });
			const data = (await response.json()) as SenderLogoStatus & { error?: string };
			if (!response.ok) throw new ApiError(data.error ?? t("domains.requestFailed"), data);
			return data;
		});
	}

	function enforceDmarc() {
		if (!window.confirm(t("domains.senderLogo.enforceConfirm", { domain: domain.hostname }))) return;
		void run(() => requestJson<SenderLogoStatus>(endpoint, "PUT", { action: "enforceDmarc" }));
	}

	if (!status) return null;
	const { logo, certificate, dmarc, record } = status;
	const policy = dmarc.policy ?? t("domains.senderLogo.policyMissing");

	return (
		<section className="mt-6">
			<h2 className="text-base font-semibold text-neutral-900">{t("domains.senderLogo.title")}</h2>
			<p className="mt-0.5 text-sm text-neutral-500">{t("domains.senderLogo.description")}</p>
			<input
				ref={logoInput}
				type="file"
				accept=".svg,image/svg+xml"
				className="hidden"
				onChange={(event) => { void upload("logo", event.target.files?.[0]); event.target.value = ""; }}
			/>
			<input
				ref={certificateInput}
				type="file"
				accept=".pem,.crt,.cer,application/x-pem-file"
				className="hidden"
				onChange={(event) => { void upload("certificate", event.target.files?.[0]); event.target.value = ""; }}
			/>
			<ul className="mt-3 space-y-2">
				<li className={`${ROW_GRID} ${logo.uploaded ? "bg-green-50" : "bg-neutral-50"}`}>
					<StatusBadge ok={logo.uploaded} tone="neutral" />
					<span className="min-w-0">
						<span className="block font-medium text-neutral-900">{t("domains.senderLogo.logo")}</span>
						<span className="block text-xs text-neutral-500">{t("domains.senderLogo.logoHint")}</span>
					</span>
					<div className="min-w-0 text-neutral-500">
						{logo.uploaded ? (
							<div className="space-y-1.5">
								<div className="flex items-center gap-2">
									{/* eslint-disable-next-line @next/next/no-img-element -- a same-origin SVG preview */}
									<img src={`${logo.url}?v=${version}`} alt="" className="h-12 w-12 rounded-full border border-neutral-200 bg-white object-contain" />
									{/* eslint-disable-next-line @next/next/no-img-element -- a same-origin SVG preview */}
									<img src={`${logo.url}?v=${version}`} alt="" className="h-12 w-12 rounded-lg border border-neutral-200 bg-white object-contain" />
								</div>
								<p className="text-xs">{t("domains.senderLogo.logoReady", { size: String(Math.max(1, Math.round((logo.bytes ?? 0) / 1024))) })}</p>
							</div>
						) : (
							<span className="text-xs">{t("domains.senderLogo.noLogo")}</span>
						)}
					</div>
					<span className="flex flex-wrap items-center gap-2">
						<Button type="button" size="sm" disabled={busy} onClick={() => logoInput.current?.click()}>
							{logo.uploaded ? t("domains.senderLogo.replace") : t("domains.senderLogo.upload")}
						</Button>
						{logo.uploaded && (
							<Button type="button" size="sm" variant="outline" className="bg-white" disabled={busy} onClick={() => void run(async () => {
								const response = await authFetch(`${endpoint}?part=logo`, { method: "DELETE", cache: "no-store" });
								return (await response.json()) as SenderLogoStatus;
							})}>
								{t("domains.senderLogo.remove")}
							</Button>
						)}
					</span>
				</li>

				<li className={`${ROW_GRID} ${dmarc.ok ? "bg-green-50" : "bg-amber-50"}`}>
					<StatusBadge ok={dmarc.ok} tone="neutral" />
					<span className="min-w-0">
						<span className="block font-medium text-neutral-900">{t("domains.senderLogo.dmarc")}</span>
						<span className="block text-xs text-neutral-500">{t("domains.senderLogo.dmarcHint")}</span>
					</span>
					<div className="min-w-0 break-words text-xs text-neutral-600">
						{dmarc.ok
							? t("domains.senderLogo.dmarcOk", { policy })
							: t("domains.senderLogo.dmarcWeak", { policy })}
						{!dmarc.ok && !status.managed && (
							<code className="mt-1 block break-all rounded bg-white px-2 py-1 font-mono text-[11px] text-neutral-800">
								_dmarc.{domain.hostname} TXT &quot;v=DMARC1; p=quarantine&quot;
							</code>
						)}
					</div>
					{!dmarc.ok && status.managed && (
						<span className="flex flex-wrap items-center gap-2">
							<Button type="button" size="sm" variant="outline" className="bg-white" disabled={busy} onClick={enforceDmarc}>
								{t("domains.senderLogo.enforce")}
							</Button>
						</span>
					)}
				</li>

				<li className={`${ROW_GRID} ${record.published ? "bg-green-50" : "bg-neutral-50"}`}>
					<StatusBadge ok={record.published} tone="neutral" />
					<span className="min-w-0">
						<span className="block font-medium text-neutral-900">{t("domains.senderLogo.record")}</span>
						<span className="block text-xs text-neutral-500">{t("domains.senderLogo.recordHint")}</span>
					</span>
					<div className="min-w-0 space-y-1 text-xs text-neutral-600">
						<p>
							{!status.https
								? t("domains.senderLogo.error.https")
								: record.published
									? t("domains.senderLogo.published")
									: status.managed
										? t("domains.senderLogo.notPublished")
										: t("domains.senderLogo.addManually")}
						</p>
						{logo.uploaded && (
							<code className="block break-all rounded bg-white px-2 py-1 font-mono text-[11px] text-neutral-800">
								{record.name} TXT &quot;{record.value}&quot;
							</code>
						)}
					</div>
					<span className="flex flex-wrap items-center gap-2">
						{logo.uploaded && status.managed && status.https && !record.published && (
							<Button type="button" size="sm" disabled={busy} onClick={() => void run(() => requestJson<SenderLogoStatus>(endpoint, "PUT", { action: "publish" }))}>
								{t("domains.senderLogo.publish")}
							</Button>
						)}
						{logo.uploaded && (
							<Button type="button" size="sm" variant="outline" className="bg-white" onClick={() => { void navigator.clipboard?.writeText(record.value).then(() => setCopied(true)); }}>
								{copied ? t("domains.senderLogo.copied") : t("domains.senderLogo.copy")}
							</Button>
						)}
					</span>
				</li>

				<li className={`${ROW_GRID} ${certificate.uploaded ? "bg-green-50" : "bg-neutral-50"}`}>
					<StatusBadge ok={certificate.uploaded} tone="neutral" />
					<span className="min-w-0">
						<span className="block font-medium text-neutral-900">{t("domains.senderLogo.certificate")}</span>
						<span className="block text-xs text-neutral-500">{t("domains.senderLogo.certificateHint")}</span>
					</span>
					<p className="min-w-0 text-xs text-neutral-600">
						{certificate.uploaded ? t("domains.senderLogo.certificateUploaded") : t("domains.senderLogo.certificateText")}
					</p>
					<span className="flex flex-wrap items-center gap-2">
						<Button type="button" size="sm" variant="outline" className="bg-white" disabled={busy || !logo.uploaded} onClick={() => certificateInput.current?.click()}>
							{t("domains.senderLogo.uploadCertificate")}
						</Button>
						{certificate.uploaded && (
							<Button type="button" size="sm" variant="outline" className="bg-white" disabled={busy} onClick={() => void run(async () => {
								const response = await authFetch(`${endpoint}?part=certificate`, { method: "DELETE", cache: "no-store" });
								return (await response.json()) as SenderLogoStatus;
							})}>
								{t("domains.senderLogo.remove")}
							</Button>
						)}
					</span>
				</li>
			</ul>
			{error && <p role="alert" className="mt-2 text-xs text-red-600">{error}</p>}
		</section>
	);
}
