"use client";

import { createElement, useEffect, useState } from "react";
import { Ban, FileCode2, Forward, Mail, MailOpen, MoreVertical, Reply, ReplyAll, Star } from "@/components/icons";
import { MessageSourceDialog } from "@/components/messages/message-source-dialog";
import { MessageActionMenu, MessageActionMenuItem, MessageActionMenuSeparator } from "@/components/message-actions/action-menu";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import {
	blockMessageContact,
	getMoveMessageActions,
	runSingleMessageAction,
} from "@/components/message-actions/utils";
import { useMessageReply } from "./use-message-reply";
import { toggleMessageStar } from "./message-list-row-actions-utils";
import type { ThreadMessageActionsProps } from "./thread-message-actions-types";
import type { ReplyMode } from "@/components/message-actions/types";

export function ThreadMessageActions({
	message,
	mailboxId,
	ownAddress,
	ownAddresses = [],
	starOnly = false,
	starInMenu = false,
}: ThreadMessageActionsProps) {
	const { t } = useLanguage();
	const [starred, setStarred] = useState(message.starred);
	const [sourceOpen, setSourceOpen] = useState(false);
	const { reply, forward, canReplyAll, pending, setPending, error, setError } = useMessageReply(message, mailboxId, ownAddress, ownAddresses);
	const moveActions = getMoveMessageActions(message.status, message.direction);

	useEffect(() => setStarred(message.starred), [message.starred]);

	async function onToggleStar() {
		setPending(true);
		setError(null);
		try {
			setStarred((await toggleMessageStar(message.id)).starred);
		} catch (nextError) {
			setError(nextError instanceof Error ? nextError.message : t("message.error.star"));
		} finally {
			setPending(false);
		}
	}

	const onReply = (mode: ReplyMode) => void reply(mode);
	const onForward = () => void forward();

	async function onMessageAction(action: Parameters<typeof runSingleMessageAction>[1]) {
		setPending(true);
		setError(null);
		try {
			await runSingleMessageAction(message.id, action);
		} catch (nextError) {
			setError(nextError instanceof Error ? nextError.message : t("message.error.update"));
		} finally {
			setPending(false);
		}
	}

	async function onBlock() {
		if (!mailboxId) return;
		setPending(true);
		setError(null);
		try {
			await blockMessageContact({ mailboxId, senderAddress: message.fromAddr });
			await runSingleMessageAction(message.id, "trash");
		} catch (nextError) {
			setError(nextError instanceof Error ? nextError.message : t("message.error.block"));
		} finally {
			setPending(false);
		}
	}

	return (
		<div className="flex items-center gap-0.5">
			{error && <span role="alert" className="mr-1 max-w-32 truncate text-xs text-red-600" title={error}>{error}</span>}
			{!starInMenu && <Tooltip label={starred ? t("message.removeStar") : t("message.star")}>
				<Button
					type="button"
					variant="ghost"
					size="sm"
					className="h-8 w-8 px-0"
					aria-label={starred ? t("message.removeStar") : t("message.star")}
					aria-pressed={starred}
					disabled={pending}
					onClick={() => void onToggleStar()}
				>
					<Star className={starred ? "h-4 w-4 fill-amber-400 text-amber-400" : "h-4 w-4"} />
				</Button>
			</Tooltip>}
			{!starOnly && (
				<>
					<Tooltip label={t("message.reply")}>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							className="h-8 w-8 px-0"
							aria-label={t("message.reply")}
							disabled={pending}
							onClick={() => onReply("reply")}
						>
							<Reply className="h-4 w-4" />
						</Button>
					</Tooltip>
					<MessageActionMenu
						label={t("common.moreActions")}
						trigger={
							<Button
								type="button"
								variant="ghost"
								size="sm"
								className="h-8 w-8 px-0"
								aria-label={t("common.moreActions")}
								disabled={pending}
							>
								<MoreVertical className="h-4 w-4" />
							</Button>
						}
					>
						<MessageActionMenuItem icon={<Reply className="h-4 w-4" />} onSelect={() => onReply("reply")}>
							{t("message.reply")}
						</MessageActionMenuItem>
						{canReplyAll && (
							<MessageActionMenuItem icon={<ReplyAll className="h-4 w-4" />} onSelect={() => onReply("replyAll")}>
								{t("message.replyAll")}
							</MessageActionMenuItem>
						)}
						<MessageActionMenuItem icon={<Forward className="h-4 w-4" />} onSelect={() => onForward()}>
							{t("message.forward")}
						</MessageActionMenuItem>
						{starInMenu && (
							<MessageActionMenuItem icon={<Star className={starred ? "h-4 w-4 fill-amber-400 text-amber-400" : "h-4 w-4"} />} onSelect={() => void onToggleStar()}>
								{starred ? t("message.removeStar") : t("message.star")}
							</MessageActionMenuItem>
						)}
						<MessageActionMenuItem icon={<FileCode2 className="h-4 w-4" />} onSelect={() => setSourceOpen(true)}>
							{t("message.showOriginal")}
						</MessageActionMenuItem>
						<MessageActionMenuSeparator />
						<MessageActionMenuItem
							icon={message.read ? <Mail className="h-4 w-4" /> : <MailOpen className="h-4 w-4" />}
							onSelect={() => void onMessageAction(message.read ? "unread" : "read")}
						>
							{message.read ? t("common.markUnread") : t("common.markRead")}
						</MessageActionMenuItem>
						{moveActions.map((item) => (
							<MessageActionMenuItem
								key={item.action}
								icon={createElement(item.icon, { size: 16 })}
								onSelect={() => void onMessageAction(item.action)}
							>
								{t(item.labelKey)}
							</MessageActionMenuItem>
						))}
						{message.direction === "inbound" && mailboxId && (
							<>
								<MessageActionMenuSeparator />
								<MessageActionMenuItem icon={<Ban className="h-4 w-4" />} onSelect={() => void onBlock()}>
									{t("message.blockContact")}
								</MessageActionMenuItem>
							</>
						)}
					</MessageActionMenu>
					<MessageSourceDialog messageId={message.id} open={sourceOpen} onOpenChange={setSourceOpen} />
				</>
			)}
		</div>
	);
}
