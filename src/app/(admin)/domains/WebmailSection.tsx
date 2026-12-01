"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { requestJson } from "./api";
import { ROW_GRID, StatusBadge } from "./status-row";
import type { Domain } from "./types";

type WebmailResponse = {
	hostname: string;
	url: string;
	status: "active" | "missing" | "taken" | "needs_permission" | "unsupported" | "error";
	message?: string;
};

/** mail.<domain>: the address people open to sign in, set up on Cloudflare with one click. */
export default function WebmailSection({ domain }: { domain: Domain }) {
	const { t } = useLanguage();
	const [state, setState] = useState<WebmailResponse | null>(null);
	const [busy, setBusy] = useState(false);
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		let active = true;
		requestJson<WebmailResponse>(`/api/domains/${domain.id}/webmail`, "GET")
			.then((data) => { if (active) setState(data); })
			.catch(() => undefined);
		return () => { active = false; };
	}, [domain.id]);

	async function setUp() {
		setBusy(true);
		try {
			setState(await requestJson<WebmailResponse>(`/api/domains/${domain.id}/webmail`, "POST"));
		} catch (error) {
			setState((current) => current && { ...current, status: "error", message: error instanceof Error ? error.message : t("domains.requestFailed") });
		} finally {
			setBusy(false);
		}
	}

	if (!state || state.status === "unsupported") return null;
	const ok = state.status === "active";
	const hint = ok
		? t("domains.webmail.activeHint")
		: state.message ?? t("domains.webmail.missingHint", { host: state.hostname });

	return (
		<section className="mt-6">
			<h2 className="text-base font-semibold text-neutral-900">{t("domains.webmail.title")}</h2>
			<p className="mt-0.5 text-sm text-neutral-500">{t("domains.webmail.description")}</p>
			<ul className="mt-3 space-y-2">
				<li className={`${ROW_GRID} ${ok ? "bg-green-50" : "bg-amber-50"}`}>
					<StatusBadge ok={ok} tone="neutral" />
					<span className="min-w-0">
						<span className="block font-medium text-neutral-900">{state.hostname}</span>
						<span className="block text-xs text-neutral-500">{ok ? t("domains.webmail.active") : t("domains.webmail.notSet")}</span>
					</span>
					<span className="min-w-0 break-words text-xs text-neutral-600">{hint}</span>
					<span className="flex flex-wrap gap-2">
						{ok ? (
							<>
								<Button type="button" size="sm" variant="outline" className="bg-white" onClick={() => { void navigator.clipboard?.writeText(state.url).then(() => setCopied(true)); }}>
									{copied ? t("domains.webmail.copied") : t("domains.webmail.copy")}
								</Button>
								<Button asChild size="sm"><a href={state.url} target="_blank" rel="noreferrer">{t("domains.webmail.open")}</a></Button>
							</>
						) : (
							<Button type="button" size="sm" disabled={busy} onClick={() => void setUp()}>
								{busy ? t("domains.checking") : t("domains.webmail.setUp")}
							</Button>
						)}
					</span>
				</li>
			</ul>
		</section>
	);
}
