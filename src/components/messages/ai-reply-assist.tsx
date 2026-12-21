"use client";

import { useState } from "react";
import { Loader2, Sparkles, X } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { THREAD_ASSIST_TONES, type ThreadAssistTone } from "@/lib/ai/thread-assist";
import { cn } from "@/lib/utils";
import { requestThreadAssist } from "./thread-assist-client";

const chip = "inline-flex h-8 max-w-full shrink-0 items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-60";

/**
 * AI help above Reply / Forward: three short replies to pick from, or a full reply written from
 * what the person says it should say. Either one opens the reply composer with the text filled in,
 * so the person reads and edits it before sending.
 */
export function AiReplyAssist({ messageId, disabled, onUse }: { messageId: string; disabled?: boolean; onUse: (text: string) => void }) {
	const { t, locale } = useLanguage();
	const [replies, setReplies] = useState<string[] | null>(null);
	const [loading, setLoading] = useState<"replies" | "draft" | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [writing, setWriting] = useState(false);
	const [instruction, setInstruction] = useState("");
	const [tone, setTone] = useState<ThreadAssistTone>("friendly");

	async function suggest() {
		setLoading("replies");
		setError(null);
		try {
			const data = await requestThreadAssist(messageId, { kind: "replies", language: locale });
			setReplies(data.replies?.length ? data.replies : null);
			if (!data.replies?.length) setError(t("ai.error"));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("ai.error"));
		} finally {
			setLoading(null);
		}
	}

	async function write(event: React.FormEvent) {
		event.preventDefault();
		if (!instruction.trim()) return;
		setLoading("draft");
		setError(null);
		try {
			const data = await requestThreadAssist(messageId, { kind: "draft", language: locale, instruction: instruction.trim(), tone });
			if (!data.body) throw new Error(t("ai.error"));
			onUse(data.body);
			setWriting(false);
			setInstruction("");
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("ai.error"));
		} finally {
			setLoading(null);
		}
	}

	const busy = disabled || loading !== null;
	return (
		<div className="mb-2 space-y-2">
			<div className="-mx-1 flex items-center gap-2 px-1 pb-0.5 max-sm:overflow-x-auto max-sm:[scrollbar-width:none] sm:flex-wrap">
				{replies ? (
					<>
						{replies.map((text) => (
							<button key={text} type="button" className={cn(chip, "border-blue-200 bg-blue-50 text-blue-900 hover:bg-blue-100")} disabled={busy} onClick={() => onUse(text)} title={text}>
								<span className="max-w-[16rem] truncate">{text}</span>
							</button>
						))}
						<button type="button" className={cn(chip, "px-2")} onClick={() => setReplies(null)} aria-label={t("navigation.close")} title={t("navigation.close")}>
							<X className="h-3.5 w-3.5" />
						</button>
					</>
				) : (
					<button type="button" className={chip} disabled={busy} onClick={() => void suggest()}>
						{loading === "replies" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />}
						{loading === "replies" ? t("ai.thinking") : t("ai.suggestReplies")}
					</button>
				)}
				{!writing && (
					<button type="button" className={chip} disabled={busy} onClick={() => { setWriting(true); setError(null); }}>
						<Sparkles className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
						{t("ai.writeWithAi")}
					</button>
				)}
			</div>
			{writing && (
				<form onSubmit={(event) => void write(event)} className="rounded-xl border border-neutral-200 bg-white p-2">
					<label htmlFor={`ai-reply-${messageId}`} className="sr-only">{t("ai.instructionLabel")}</label>
					<textarea
						id={`ai-reply-${messageId}`}
						value={instruction}
						onChange={(event) => setInstruction(event.target.value)}
						onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}
						rows={2}
						maxLength={1000}
						autoFocus
						placeholder={t("ai.instructionPlaceholder")}
						className="block w-full resize-none rounded-md bg-transparent px-2 py-1 text-sm text-neutral-900 outline-none placeholder:text-neutral-400"
					/>
					<div className="mt-1 flex flex-wrap items-center gap-2">
						<div role="radiogroup" aria-label={t("campaigns.ai.tone")} className="flex items-center rounded-lg bg-neutral-100 p-0.5">
							{THREAD_ASSIST_TONES.map((value) => (
								<button key={value} type="button" role="radio" aria-checked={tone === value} onClick={() => setTone(value)} className={cn("rounded-md px-2 py-1 text-xs font-medium text-neutral-500 hover:text-neutral-900", tone === value && "bg-white text-neutral-900 shadow-sm")}>
									{t(`campaigns.ai.tone.${value}`)}
								</button>
							))}
						</div>
						<div className="ml-auto flex items-center gap-2">
							<button type="button" className="rounded-full px-3 py-1.5 text-xs font-medium text-neutral-600 hover:bg-neutral-100" onClick={() => { setWriting(false); setError(null); }}>{t("common.cancel")}</button>
							<button type="submit" disabled={busy || !instruction.trim()} className="inline-flex items-center gap-1.5 rounded-full bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50">
								{loading === "draft" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
								{loading === "draft" ? t("ai.writing") : t("ai.writeReply")}
							</button>
						</div>
					</div>
				</form>
			)}
			{error && <p role="alert" className="text-xs text-red-600">{error}</p>}
		</div>
	);
}
