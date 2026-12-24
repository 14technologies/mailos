"use client";

import Link from "next/link";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";

export function NotFoundScreen() {
	const { t } = useLanguage();
	return (
		<main className="flex min-h-dvh items-center justify-center bg-white px-6 text-neutral-900">
			<div className="max-w-sm space-y-3">
				<h1 className="text-2xl font-semibold">{t("notFound.title")}</h1>
				<p className="text-sm leading-6 text-neutral-600">{t("notFound.body")}</p>
				<Button asChild className="mt-2"><Link href="/inbox">{t("notFound.action")}</Link></Button>
			</div>
		</main>
	);
}
