"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Reply } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { EmailHtmlRenderer } from "@/components/messages/email-html-renderer";
import { getMessageBodyDisplay, resolveInlineAttachmentUrls } from "@/app/(dashboard)/inbox/[messageId]/utils";
import { fetchMessageThread } from "@/components/messages/message-thread-cache";
import type { ThreadMessage } from "@/hooks/types";
import { getEmailDisplayName } from "@/lib/email/address";
import { formatUserDate } from "@/lib/time/utils";
import { cn } from "@/lib/utils";
import { answeredMessage, replyContext, type ReplyContext } from "./reply-context";
import { textToHtml } from "./rich-text-utils";

/**
 * The message being answered, shown above the reply: who wrote it, when, and its first lines,
 * with the whole message a tap away. On a phone the composer covers the conversation, so this
 * is the only place the person can still read what they are replying to.
 *
 * It reads the reply's quote. A draft without one (written by an AI app or the assistant) looks its
 * original up in the conversation.
 */
export function ReplyContextCard({ quotedHtml, draftId = null, inReplyTo = null }: { quotedHtml: string | null; draftId?: string | null; inReplyTo?: string | null }) {
	const { t } = useLanguage();
	const [open, setOpen] = useState(false);
	const [original, setOriginal] = useState<ThreadMessage | null>(null);
	const lookUp = !quotedHtml && inReplyTo ? draftId : null;
	useEffect(() => {
		setOriginal(null);
		if (!lookUp) return;
		let cancelled = false;
		// Without the original the reply can still be written and sent, so a failed look-up stays quiet.
		fetchMessageThread(lookUp).then((messages) => { if (!cancelled) setOriginal(answeredMessage(messages, inReplyTo)); }).catch(() => {});
		return () => { cancelled = true; };
	}, [lookUp, inReplyTo]);
	const { context, html } = useMemo((): { context: ReplyContext | null; html: string | null } => {
		if (quotedHtml) return { context: replyContext(quotedHtml), html: quotedHtml };
		if (!original) return { context: null, html: null };
		const body = getMessageBodyDisplay(original.textBody, original.htmlBody, original.snippet);
		return {
			context: {
				sender: original.fromAddr,
				when: formatUserDate(original.createdAt, { month: "short", day: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }),
				preview: original.snippet ?? "",
			},
			html: resolveInlineAttachmentUrls(body.htmlBody, original.id, original.attachments) ?? textToHtml(body.latestContent),
		};
	}, [quotedHtml, original]);
	if (!context || !html) return null;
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
					<EmailHtmlRenderer html={html} preserveLeadingQuote />
				</div>
			) : (
				context.preview && <p className="mt-1 line-clamp-3 whitespace-pre-line break-words text-[13px] text-neutral-700">{context.preview}</p>
			)}
		</div>
	);
}
