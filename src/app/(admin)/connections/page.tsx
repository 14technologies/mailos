"use client";

import { useCallback, useEffect, useState } from "react";
import { CloudflareConnect } from "@/app/(auth)/register/cloudflare-connect";
import ResendKeyRow from "@/app/(admin)/domains/ResendKeyRow";
import { StatusRow } from "@/app/(admin)/domains/status-row";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

type CloudflareStatus = { configured: boolean; source: "deployment" | "app" | null };

/**
 * Every outside service MailOS signs in to, in one place: connect, check or replace each one
 * without opening the Cloudflare dashboard's Worker settings.
 */
export default function ConnectionsPage() {
	const { t } = useLanguage();
	const [cloudflare, setCloudflare] = useState<CloudflareStatus | null>(null);
	const [replacing, setReplacing] = useState(false);
	const [resendConfigured, setResendConfigured] = useState<boolean | null>(null);
	const [error, setError] = useState("");

	const loadCloudflare = useCallback(async () => {
		const response = await fetch("/api/setup/cloudflare-token", { cache: "no-store" });
		if (response.ok) setCloudflare((await response.json()) as CloudflareStatus);
	}, []);

	useEffect(() => {
		void loadCloudflare();
		void fetch("/api/admin/resend-key", { cache: "no-store" })
			.then((response) => (response.ok ? (response.json() as Promise<{ configured?: boolean }>) : null))
			.then((data) => setResendConfigured(!!data?.configured))
			.catch(() => setResendConfigured(false));
	}, [loadCloudflare]);

	const cloudflareHint = cloudflare?.source === "deployment" ? t("connections.cfFromDeployment") : t("connections.cfHint");

	return (
		<div className="space-y-6">
			<div>
				<h1 className="text-2xl font-medium text-neutral-900 md:text-3xl">{t("connections.title")}</h1>
				<p className="mt-2 text-sm text-neutral-500">{t("connections.description")}</p>
			</div>

			<Card className="space-y-4 rounded-3xl border-0 bg-white p-6">
				<h2 className="text-lg font-medium text-neutral-900">Cloudflare</h2>
				<ul className="space-y-2">
					<StatusRow
						ok={!!cloudflare?.configured && !replacing}
						title={t("connections.cfTitle")}
						hint={cloudflareHint}
						action={cloudflare?.configured && cloudflare.source === "app" && !replacing ? (
							<Button size="sm" variant="outline" className="bg-white" onClick={() => setReplacing(true)}>{t("resend.replace")}</Button>
						) : undefined}
					>
						{cloudflare === null ? t("domains.checking") : cloudflare.configured ? t("connections.connected") : t("connections.notConnected")}
					</StatusRow>
				</ul>
				{cloudflare && (!cloudflare.configured || replacing) && (
					<CloudflareConnect
						onConnected={() => {
							setReplacing(false);
							void loadCloudflare();
						}}
					/>
				)}
			</Card>

			<Card className="space-y-4 rounded-3xl border-0 bg-white p-6">
				<div>
					<h2 className="text-lg font-medium text-neutral-900">Resend</h2>
					<p className="mt-1 text-sm text-neutral-500">{t("connections.resendDescription")}</p>
				</div>
				<ul className="space-y-2">
					<ResendKeyRow configured={resendConfigured} onChanged={setResendConfigured} onError={setError} />
				</ul>
				{error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
			</Card>
		</div>
	);
}
