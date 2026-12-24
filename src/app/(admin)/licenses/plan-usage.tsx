"use client";

import { useLanguage } from "@/components/language-provider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { PlanUsage } from "@/lib/licenses/types";

export function PlanUsageCard({ usage }: { usage: PlanUsage }) {
	const { t } = useLanguage();
	const rows = [
		{ label: t("licenses.usage.mailboxes"), ...usage.mailboxes },
		{ label: t("licenses.usage.logins"), ...usage.logins },
		{ label: t("licenses.usage.domains"), ...usage.domains },
	];
	const over = rows.some((row) => row.limit !== null && row.used > row.limit);

	return (
		<Card className="rounded-3xl border-0 bg-white p-6">
			<CardHeader className="py-0"><CardTitle>{t("licenses.usage.title")}</CardTitle></CardHeader>
			<CardContent className="pt-5">
				<dl className="grid gap-4 sm:grid-cols-3">
					{rows.map((row) => (
						<div key={row.label}>
							<dt className="text-sm text-neutral-500">{row.label}</dt>
							<dd className="mt-1 font-medium text-neutral-900">
								{row.limit === null ? t("licenses.usage.unlimited", { used: row.used }) : t("licenses.usage.of", { used: row.used, limit: row.limit })}
							</dd>
							{row.limit !== null && (
								<span aria-hidden="true" className="mt-2 block h-1.5 overflow-hidden rounded-full bg-neutral-100">
									<span className={`block h-full rounded-full ${row.used >= row.limit ? "bg-amber-600" : "bg-blue-600"}`} style={{ width: `${Math.min(100, (row.used / row.limit) * 100)}%` }} />
								</span>
							)}
						</div>
					))}
				</dl>
				{over && <p className="mt-4 text-sm text-amber-800">{t("licenses.usage.over")}</p>}
			</CardContent>
		</Card>
	);
}
