"use client";

import { useEffect, useState } from "react";
import { Copy } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";

/** Settings → API keys: the one address people paste into Claude, ChatGPT or another AI app. */
export function ConnectAiApp() {
	const { t } = useLanguage();
	const [origin, setOrigin] = useState("");
	const [copied, setCopied] = useState(false);
	useEffect(() => setOrigin(window.location.origin), []);
	const url = `${origin}/mcp`;

	return (
		<section className="space-y-3 rounded-2xl bg-white px-5 py-4 dark:bg-neutral-900">
			<div>
				<h2 className="text-base font-semibold">{t("connectAi.title")}</h2>
				<p className="mt-1 text-sm text-neutral-500">{t("connectAi.description")}</p>
			</div>
			<div className="flex flex-wrap items-center gap-2">
				<code className="min-w-0 flex-1 break-all rounded-lg bg-neutral-100 px-3 py-2 text-sm dark:bg-neutral-800">{url}</code>
				<Button type="button" size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })}>
					<Copy className="h-4 w-4" />{copied ? t("common.copied") : t("connectAi.copy")}
				</Button>
			</div>
			<ul className="list-disc space-y-1 pl-5 text-sm text-neutral-600 dark:text-neutral-300">
				<li>{t("connectAi.claude")}</li>
				<li>{t("connectAi.chatgpt")}</li>
				<li>{t("connectAi.other")}</li>
			</ul>
			<p className="text-xs text-neutral-500">{t("connectAi.control")}</p>
		</section>
	);
}
