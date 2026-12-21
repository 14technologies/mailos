"use client";

import { useState } from "react";
import { useCompose } from "@/components/compose/compose-context";
import { useLanguage } from "@/components/language-provider";
import { getOwnAddressForMessage } from "@/app/(dashboard)/inbox/[messageId]/utils";
import {
	createForwardDraft,
	createReplyDraft,
	getReplyRecipients,
	getReplyThreading,
	hasAdditionalRecipients,
} from "@/components/message-actions/utils";
import type { ReplyMode } from "@/components/message-actions/types";
import type { ThreadMessage } from "@/hooks/types";

/** Reply, reply all and forward for one message of a conversation, opening the draft in the composer. */
export function useMessageReply(
	message: ThreadMessage,
	mailboxId: string | null,
	ownAddress: string | null | undefined,
	ownAddresses: string[] = [],
) {
	const { t } = useLanguage();
	const { openDraftComposer } = useCompose();
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const canReplyAll = hasAdditionalRecipients(message, ownAddresses);
	const replyFromAddress = ownAddresses.length > 0
		? getOwnAddressForMessage(message, ownAddresses)
		: ownAddress;

	async function reply(mode: ReplyMode, initialText?: string) {
		setPending(true);
		setError(null);
		try {
			const draftId = await createReplyDraft({
				mailboxId,
				senderAddress: message.fromAddr,
				ownAddress: replyFromAddress,
				subject: message.subject,
				bodyText: message.textBody,
				bodyHtml: message.htmlBody,
				sentAt: message.createdAt,
				recipients: getReplyRecipients(message, ownAddresses, mode),
				threading: getReplyThreading(message),
				initialText,
			});
			openDraftComposer(draftId);
		} catch (nextError) {
			setError(nextError instanceof Error ? nextError.message : t("message.error.reply"));
		} finally {
			setPending(false);
		}
	}

	async function forward() {
		setPending(true);
		setError(null);
		try {
			const draftId = await createForwardDraft({
				mailboxId,
				ownAddress: replyFromAddress,
				message,
				bodyText: message.textBody,
				bodyHtml: message.htmlBody,
			});
			openDraftComposer(draftId);
		} catch (nextError) {
			setError(nextError instanceof Error ? nextError.message : t("message.error.forward"));
		} finally {
			setPending(false);
		}
	}

	return { reply, forward, canReplyAll, pending, setPending, error, setError };
}
