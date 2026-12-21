"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Reply } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { EmailHtmlRenderer } from "@/components/messages/email-html-renderer";
import { getEmailDisplayName } from "@/lib/email/address";
import { cn } from "@/lib/utils";
import { replyContext } from "./reply-context";

/**
 * The message being answered, shown above the reply: who wrote it, when, and its first lines,
 * with the whole message a tap away. On a phone the composer covers the conversation, so this
 * is the only place the person can still read what they are replying to.
 */
export function ReplyContextCard({ quotedHtml }: { quotedHtml: string | null }) {
	const { t } = useLanguage();
	const [open, setOpen] = useState(false);
	const context = useMemo(() => replyContext(quotedHtml), [quotedHtml]);
	if (!context || !quotedHtml) return null;
	const name = context.sender ? getEmailDisplayName(context.sender) : "";
	return (
		<div className="mx-4 mt-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm">
			<button
				type="button"
				onClick={() => setOpen((value) => !value)}
				aria-expanded={open}
				className="flex w-full min-w-0 items-center gap-2 text-left"
			>
				<Reply className="h-3.5 w-3.5 shrink-0 text-neutral-500" aria-hidden="true" />
				<span className="min-w-0 flex-1 truncate text-xs text-neutral-500">
					{name ? t("compose.replyingTo", { name }) : t("compose.replyingToMessage")}
					{context.when && <span className="text-neutral-400"> · {context.when}</span>}
				</span>
				<span className="shrink-0 text-xs font-medium text-blue-700">{open ? t("compose.originalLess") : t("compose.originalMore")}</span>
				<ChevronDown className={cn("h-4 w-4 shrink-0 text-neutral-500 transition-transform", open && "rotate-180")} aria-hidden="true" />
			</button>
			{open ? (
				<div className="mt-2 max-h-[40vh] overflow-auto rounded-md bg-white p-2">
					<EmailHtmlRenderer html={quotedHtml} preserveLeadingQuote />
				</div>
			) : (
				context.preview && <p className="mt-1 line-clamp-3 whitespace-pre-line break-words text-[13px] text-neutral-700">{context.preview}</p>
			)}
		</div>
	);
}
