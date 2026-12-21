"use client";

import { useState } from "react";
import { Loader2, Sparkles, X } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import type { ThreadSummary as Summary } from "@/lib/ai/thread-assist";
import { requestThreadAssist } from "./thread-assist-client";

/**
 * "Summarize" under the subject: the AI's short account of the conversation and what is still
 * waiting on the person. Shown only when the organisation has AI turned on.
 */
export function ThreadSummary({ messageId, className }: { messageId: string; className?: string }) {
	const { t, locale } = useLanguage();
	const [state, setState] = useState<{ status: "idle" | "loading" } | { status: "done"; summary: Summary } | { status: "error"; message: string }>({ status: "idle" });

	async function summarize() {
		setState({ status: "loading" });
		try {
			const data = await requestThreadAssist(messageId, { kind: "summary", language: locale });
			setState(data.summary ? { status: "done", summary: data.summary } : { status: "error", message: t("ai.error") });
		} catch (cause) {
			setState({ status: "error", message: cause instanceof Error ? cause.message : t("ai.error") });
		}
	}

	if (state.status === "idle" || state.status === "loading") {
		return (
			<div className={className}>
				<button
					type="button"
					onClick={() => void summarize()}
					disabled={state.status === "loading"}
					className="inline-flex h-8 items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-70"
				>
					{state.status === "loading" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />}
					{state.status === "loading" ? t("ai.summarizing") : t("ai.summarize")}
				</button>
			</div>
		);
	}

	return (
		<div className={className}>
			<section aria-label={t("ai.summaryTitle")} className="relative rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-neutral-800">
				<button type="button" onClick={() => setState({ status: "idle" })} aria-label={t("navigation.close")} title={t("navigation.close")} className="absolute right-2 top-2 rounded-full p-1 text-neutral-500 hover:bg-blue-100">
					<X className="h-4 w-4" />
				</button>
				<p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-blue-800">
					<Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
					{t("ai.summaryTitle")}
				</p>
				{state.status === "error" || state.status !== "done" ? (
					<p role="alert" className="pr-6 text-red-700">
						{state.status === "error" ? state.message : t("ai.error")}{" "}
						<button type="button" onClick={() => void summarize()} className="font-medium underline">{t("ai.retry")}</button>
					</p>
				) : (
					<>
						<p className="whitespace-pre-line pr-6 leading-relaxed">{state.summary.summary}</p>
						{state.summary.actions.length > 0 && (
							<>
								<p className="mt-2 text-xs font-semibold text-neutral-600">{t("ai.waitingOnYou")}</p>
								<ul className="mt-1 list-disc space-y-0.5 pl-5">
									{state.summary.actions.map((item) => <li key={item}>{item}</li>)}
								</ul>
							</>
						)}
						<p className="mt-2 text-[11px] text-neutral-500">{t("ai.checkNote")}</p>
					</>
				)}
			</section>
		</div>
	);
}
