"use client";

import { Forward, Reply, ReplyAll } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { cn } from "@/lib/utils";
import type { ThreadMessage } from "@/hooks/types";
import { useMessageReply } from "./use-message-reply";
import { AiReplyAssist } from "./ai-reply-assist";

const pill = "inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full border border-neutral-300 px-5 text-sm font-medium text-neutral-800 hover:bg-neutral-100 disabled:opacity-50 max-sm:h-12 max-sm:border-0 max-sm:bg-[var(--mailos-reply-pill)] max-sm:text-[15px] max-sm:text-[var(--mailos-reply-pill-text)]";

/**
 * Reply, Reply all and Forward under a conversation, like Gmail. On phones it stays pinned to the
 * bottom of the screen; on wider screens it sits after the last message.
 */
export function MessageReplyBar({
	message,
	mailboxId,
	ownAddress,
	ownAddresses,
	aiEnabled = false,
}: {
	message: ThreadMessage;
	mailboxId: string | null;
	ownAddress?: string | null;
	ownAddresses?: string[];
	/** Show "Suggest replies" and "Write with AI" when the organisation has AI turned on. */
	aiEnabled?: boolean;
}) {
	const { t } = useLanguage();
	const { reply, forward, canReplyAll, pending, error } = useMessageReply(message, mailboxId, ownAddress, ownAddresses);

	return (
		<div
			className="mailos-reply-bar bg-white px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-8 sm:pt-4 sm:pl-16"
		>
			{error && <p role="alert" className="mb-2 text-xs text-red-600">{error}</p>}
			{aiEnabled && <AiReplyAssist messageId={message.id} disabled={pending} onUse={(text) => void reply("reply", text)} />}
			<div className="flex items-center gap-2 max-sm:gap-2.5">
				{canReplyAll ? (
					<button type="button" className={cn(pill, "max-sm:w-12 max-sm:px-0")} disabled={pending} onClick={() => void reply("reply")} aria-label={t("message.reply")} title={t("message.reply")}>
						<Reply className="h-5 w-5" />
						<span className="max-sm:sr-only">{t("message.reply")}</span>
					</button>
				) : (
					<button type="button" className={cn(pill, "max-sm:flex-1")} disabled={pending} onClick={() => void reply("reply")}>
						<Reply className="h-5 w-5" />
						{t("message.reply")}
					</button>
				)}
				{canReplyAll && (
					<button type="button" className={cn(pill, "max-sm:flex-1")} disabled={pending} onClick={() => void reply("replyAll")}>
						<ReplyAll className="h-5 w-5" />
						{t("message.replyAll")}
					</button>
				)}
				<button type="button" className={cn(pill, "max-sm:flex-1")} disabled={pending} onClick={() => void forward()}>
					<Forward className="h-5 w-5" />
					{t("message.forward")}
				</button>
			</div>
		</div>
	);
}
