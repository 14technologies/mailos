"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Send } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { useCurrentUser } from "@/hooks/use-current-user";
import { authFetch } from "@/lib/auth/client";

type DomainRow = { id: string; hostname: string; sendingProvider?: string; dnsSkipped?: boolean };

const DISMISSED_KEY = "mailos-sending-reminder-dismissed";

/** A new installation can receive mail but not send any until a sending service is chosen; say so before the first email fails. */
export function TurnOnSendingBanner() {
	const { t } = useLanguage();
	const user = useCurrentUser();
	const canManage = !!user && (user.isPrimaryAdmin || (user.role === "admin" && user.canManageDomains));
	const [domain, setDomain] = useState<DomainRow | null>(null);

	useEffect(() => {
		if (!canManage) return;
		let active = true;
		authFetch("/api/domains", { redirectOnUnauthorized: false })
			.then(async (res) => (res.ok ? ((await res.json()) as { domains?: DomainRow[] }).domains ?? [] : []))
			.then((domains) => {
				const canSend = domains.some((item) => item.sendingProvider && item.sendingProvider !== "none");
				const first = domains.find((item) => !item.dnsSkipped);
				if (active && !canSend && first && localStorage.getItem(DISMISSED_KEY) !== first.hostname) setDomain(first);
			})
			.catch(() => undefined);
		return () => { active = false; };
	}, [canManage]);

	if (!domain) return null;

	function dismiss() {
		if (domain) localStorage.setItem(DISMISSED_KEY, domain.hostname);
		setDomain(null);
	}

	return (
		<div role="status" className="mx-2 mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-900">
			<Send className="h-4 w-4 shrink-0" />
			<div className="min-w-0 flex-1 basis-64">
				<p className="font-semibold">{t("sendingReminder.title", { domain: domain.hostname })}</p>
				<p className="text-neutral-600">{t("sendingReminder.body")}</p>
			</div>
			<div className="flex items-center gap-2">
				<Button asChild size="sm"><Link href={`/domains?domain=${encodeURIComponent(domain.id)}`}>{t("sendingReminder.action")}</Link></Button>
				<Button type="button" size="sm" variant="ghost" onClick={dismiss}>{t("sendingReminder.dismiss")}</Button>
			</div>
		</div>
	);
}
