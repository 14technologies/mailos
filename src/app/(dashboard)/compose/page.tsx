"use client";

import { useLanguage } from "@/components/language-provider";
import { ComposeForm } from "@/components/compose/compose-form";

export default function ComposePage() {
	const { t } = useLanguage();
	return (
		// On a phone the form fills the screen under the heading, so Send is in view without scrolling.
		<div className="flex h-full flex-col overflow-auto p-8 max-md:p-4">
			<div className="mb-6 shrink-0 max-md:mb-4">
				<h1 className="text-2xl font-normal text-neutral-900">{t("compose.pageTitle")}</h1>
				<p className="mt-1 text-sm text-neutral-500">{t("compose.pageDescription")}</p>
			</div>
			<div className="min-h-0 flex-1 md:flex-none">
				<ComposeForm mode="page" />
			</div>
		</div>
	);
}
