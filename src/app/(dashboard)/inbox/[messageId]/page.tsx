"use client";

import { ChatReplyBar } from "@/components/messages/chat-reply-bar";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Cloud, ExternalLink } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { formatUserDate } from "@/lib/time/utils";
import { markMessageRead } from "@/components/mark-read";
import { useSelectedMailbox } from "@/components/mailbox-provider";
import { ContactDetailsTrigger } from "@/components/contacts/contact-details";
import { ContactAvatar } from "@/components/contacts/contact-avatar";
import { MessageActions } from "@/components/message-actions/message-actions";
import { MessageAttachmentViewer } from "@/components/message-attachment-viewer";
import { MessageAttachmentCard } from "@/components/message-attachment-card";
import { MessageDetailSkeleton } from "@/components/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { usePageLoading } from "@/components/page-loading";
import { PreviousMessage } from "@/components/previous-message";
import { ConversationThread } from "@/components/messages/conversation-thread";
import { MessageDetailNavigation } from "@/components/messages/message-detail-navigation";
import { MessageReadingHeaderButton } from "@/components/messages/message-reading-header-button";
import { ScheduledSendBanner } from "@/components/messages/scheduled-send-banner";
import { formatScheduledSendTime } from "@/components/messages/scheduled-send-utils";
import { QuotedEmailToggle } from "@/components/messages/quoted-email-toggle";
import { ThreadMessageActions } from "@/components/messages/thread-message-actions";
import { MessageUnsubscribeButton } from "@/components/messages/unsubscribe-button";
import { MessageDetailsPanel } from "@/components/messages/message-details-panel";
import { SenderCheckNotice } from "@/components/messages/sender-check-notice";
import { useMessageThread } from "@/components/messages/use-message-thread";
import { useLatestMessagesFirst } from "@/components/messages/use-latest-messages-first";
import { useMessageListVisibility } from "@/components/messages/message-list-visibility";
import { useChatConversationStyle } from "@/components/messages/use-chat-conversation-style";
import { MessageRecipientsToggle } from "@/components/messages/message-recipients-toggle";
import { MessageReplyBar } from "@/components/messages/message-reply-bar";
import { SubjectStarButton } from "@/components/messages/subject-star-button";
import { formatMessageListTimestamp } from "@/components/messages/utils";
import { useShowFullRecipientAddresses } from "@/components/messages/use-show-full-recipient-addresses";
import type { MessageAttachment, MessageDetailResponse } from "./types";
import {
  fetchMessageDetail,
  fetchMessageMetadata,
  getCachedMessageDetailForDisplay,
  getMessageBodyDisplay,
  getMessageHeaderParties,
  getOwnAddressForMessage,
  resolveInlineAttachmentUrls,
} from "./utils";
import { extractCloudAttachments } from "./cloud-attachment-utils";
import { EmailHtmlRenderer } from "@/components/messages/email-html-renderer";
import { getEmailAddress } from "@/lib/email/address";
import { useRemoteContent } from "@/components/messages/use-remote-content";
import clsx from "clsx";
import { useAssistantOpen } from "@/components/agent/assistant-open-state";
import { useMessageContentScroll } from "./use-message-content-scroll";
import { useAssistantAvailability } from "../../use-assistant-availability";
import { ThreadSummary } from "@/components/messages/thread-summary";
import { useSendViewStatus } from "@/components/messages/use-send-view-status";

const EMPTY_ATTACHMENTS: MessageAttachment[] = [];

export default function MessageDetailPage() {
  const params = useParams<{ messageId: string }>();
  return <MessageDetailContent key={params.messageId} messageId={params.messageId} />;
}

function MessageDetailContent({ messageId }: { messageId: string }) {
  const { t } = useLanguage();
  const [chatStyle] = useChatConversationStyle();
  const aiEnabled = useAssistantAvailability() === true;
  const { selectedMailbox, mailboxes } = useSelectedMailbox();
  useSendViewStatus(messageId);
  const [data, setData] = useState<MessageDetailResponse | null>(
    () => getCachedMessageDetailForDisplay(messageId) ?? null,
  );
  const [loading, setLoading] = useState(
    () => !getCachedMessageDetailForDisplay(messageId)?.message,
  );
  const [bodyPending, setBodyPending] = useState(() => {
    const cached = getCachedMessageDetailForDisplay(messageId);
    return !!cached?.message && !cached.body;
  });
  const [bodyError, setBodyError] = useState(false);
  const [previewAttachment, setPreviewAttachment] =
    useState<MessageAttachment | null>(null);
  const [threadExpanded, setThreadExpanded] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [latestMessagesFirst] = useLatestMessagesFirst();
  const conversationMessagesFirst = chatStyle ? false : latestMessagesFirst;
  const { enabled: showFullRecipientAddresses } = useShowFullRecipientAddresses();
  const remote = useRemoteContent(
    data?.message ? getEmailAddress(data.message.fromAddr) : undefined,
    data?.message?.status === "spam",
  );
  const { visible: messageListVisible, backLabel } = useMessageListVisibility();
  usePageLoading(loading, true);
  const thread = useMessageThread(messageId, data?.message?.threadId);
  const assistantVisible = useAssistantOpen();
  const isAnyPanelVisible = messageListVisible || assistantVisible;
  const { scrollRef, scrolled, handleScroll } = useMessageContentScroll(messageId, loading);

  useEffect(() => {
    let cancelled = false;

    async function loadMessage() {
      const cachedData = getCachedMessageDetailForDisplay(messageId);
      if (cachedData?.message) {
        setData(cachedData);
        setLoading(false);
        if (!cachedData.message.read) void markMessageRead(cachedData.message.id);
        if (cachedData.body) {
          setBodyPending(false);
          if (cachedData.attachments !== undefined) return;
          try {
            const metadata = await fetchMessageMetadata(messageId);
            if (!cancelled) setData((current) => current ? { ...current, ...metadata } : current);
          } catch { /* Metadata is optional. */ }
          return;
        }
        setBodyPending(true);
        setBodyError(false);
        try {
          const full = await fetchMessageDetail(messageId, true);
          if (!cancelled) {
            setData((current) => {
              // A prefetched body may predate the read flip.
              if (current?.message?.read && full.message) return { ...full, message: { ...full.message, read: true } };
              return full;
            });
            setBodyPending(false);
          }
        } catch {
          if (!cancelled) {
            setBodyPending(false);
            setBodyError(true);
          }
        }
        return;
      }
      setLoading(true);
      const nextData = await fetchMessageDetail(messageId).catch(() => fetchMessageDetail(messageId)).catch(() => ({ error: t("message.notFound") }));
      if (!cancelled) {
        setData(nextData);
        setLoading(false);
        if ("message" in nextData && nextData.message && !nextData.message.read) void markMessageRead(nextData.message.id);
      }
    }

    void loadMessage();
    return () => {
      cancelled = true;
    };
  }, [messageId]);

  // A bulk read/unread action can include the message that is already open.
  // Keep the mounted reader in sync with the cache instead of remounting it.
  useEffect(() => {
    function syncCachedReadState() {
      const cached = getCachedMessageDetailForDisplay(messageId);
      if (!cached?.message) return;
      const cachedRead = cached.message.read;
      setData((current) => {
        if (!current?.message || current.message.read === cachedRead) return current;
        return { ...current, message: { ...current.message, read: cachedRead } };
      });
    }
    window.addEventListener("mailos:messages-changed", syncCachedReadState);
    return () => window.removeEventListener("mailos:messages-changed", syncCachedReadState);
  }, [messageId]);

  async function retryBody() {
    setBodyPending(true);
    setBodyError(false);
    try {
      const full = await fetchMessageDetail(messageId, true);
      setData((current) => {
        if (current?.message?.read && full.message) return { ...full, message: { ...full.message, read: true } };
        return full;
      });
      setBodyPending(false);
    } catch {
      setBodyPending(false);
      setBodyError(true);
    }
  }

  const message = data?.message;
  const body = data?.body;
  const attachments = data?.attachments ?? EMPTY_ATTACHMENTS;
  const scheduledAt = data?.scheduledAt;
  const messageMailbox =
    mailboxes.find((mailbox) => mailbox.id === message?.mailboxId) ?? selectedMailbox;
  const currentAccountName =
    messageMailbox?.displayName ?? messageMailbox?.localPart;
  const headerParties = message
    ? getMessageHeaderParties(message, currentAccountName)
    : null;
  const fromName = headerParties?.fromName ?? "";
  const fromAddress = headerParties?.fromAddress ?? "";
  const ownAddresses = messageMailbox
    ? messageMailbox.senderAddresses?.length
      ? messageMailbox.senderAddresses
      : [`${messageMailbox.localPart}@${messageMailbox.hostname}`]
    : [];
  const ownAddress = message ? getOwnAddressForMessage(message, ownAddresses) : "";
  const bodyDisplay = useMemo(
    () => getMessageBodyDisplay(body?.textBody, body?.htmlBody, message?.snippet, ownAddress),
    [body?.textBody, body?.htmlBody, message?.snippet, ownAddress],
  );
  const htmlBody = useMemo(
    () => resolveInlineAttachmentUrls(bodyDisplay.htmlBody, message?.id ?? "", attachments),
    [attachments, bodyDisplay.htmlBody, message?.id],
  );
  const quotedHtml = useMemo(
    () => resolveInlineAttachmentUrls(bodyDisplay.quotedHtml, message?.id ?? "", attachments),
    [attachments, bodyDisplay.quotedHtml, message?.id],
  );
  const cloudAttachmentResult = useMemo(
    () => extractCloudAttachments(bodyDisplay.latestContent),
    [bodyDisplay.latestContent],
  );

  if (loading) {
    return <MessageDetailSkeleton />;
  }

  if (!message) {
    return (
      <p className="px-6 py-4 text-sm text-neutral-500">
        {data?.error ?? t("message.notFound")}
      </p>
    );
  }

  const currentThreadMessage = {
    ...message,
    textBody: body?.textBody ?? null,
    htmlBody: body?.htmlBody ?? null,
    attachments,
  };
  // Gmail answers the newest message of the conversation.
  const latestMessage = [currentThreadMessage, ...thread.messages].reduce((latest, item) =>
    new Date(item.createdAt).getTime() > new Date(latest.createdAt).getTime() ? item : latest);
  const messageDate = (withTime: boolean) => scheduledAt
    ? formatScheduledSendTime(scheduledAt, t)
    : formatUserDate(message.createdAt, withTime
      ? { month: "short", day: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }
      : { month: "short", day: "2-digit", year: "numeric" });
  return (<>

    <div className={clsx("flex py-2 h-12 items-center px-2 border-b sticky top-0 bg-white z-40 gap-3 max-sm:h-14 max-sm:gap-1", scrolled ? "border-neutral-200" : "border-transparent")}>
      <MessageReadingHeaderButton assistantVisible={assistantVisible} />
      {/* <div className="min-w-0 flex-1" /> */}
      {/* <div className="flex items-center flex-row gap-6">
					<Link
						href={getMessageBackHref(message.direction, message.status)}
						className="rounded-full p-2 text-neutral-600 hover:bg-neutral-100"
					>
						<ArrowLeft className="h-5 w-5 rtl:rotate-180" />
					</Link>
				</div> */}
      <MessageActions
        messageId={message.id}
        mailboxId={message.mailboxId}
        senderAddress={message.fromAddr}
        direction={message.direction}
        status={message.status}
        read={message.read}
        unsubscribeUrl={data.unsubscribeUrl ?? data.unsubscribeViaBody}
        subject={message.subject}
        bodyText={body?.textBody}
        ownAddress={ownAddress}
        ownAddresses={ownAddresses}
        message={message}
        messageMeta={message}
        bodyHtml={body?.htmlBody}
      />
      <div className="contents max-sm:hidden">
        <MessageDetailNavigation messageId={message.id} unread={message.direction === "inbound" && !message.read} />
      </div>
    </div>

    <div ref={scrollRef} onScroll={handleScroll} className="h-full overflow-y-auto overscroll-contain scrollbar-gutter-stable flex-1 min-h-0">
    <div className="flex min-h-full flex-col">
      <div className={clsx(!isAnyPanelVisible ? "sm:pl-16" : "sm:pl-10", "flex items-start gap-2 px-4 pb-3 pt-2 sm:pr-6 max-sm:pb-4")}>
        <h1 className="min-w-0 flex-1 text-2xl text-neutral-900 max-sm:text-[26px] max-sm:leading-[1.3]" title={message.subject ?? t("list.noSubject")}>
          {message.subject ?? t("list.noSubject")}
          {backLabel && (
            <span className="ml-2 inline-block translate-y-[-3px] rounded-md bg-neutral-100 px-1.5 py-0.5 align-middle text-xs font-normal text-neutral-700 max-sm:text-[13px]">
              {backLabel}
            </span>
          )}
        </h1>
        <SubjectStarButton key={message.id} messageId={message.id} starred={message.starred} />
      </div>
      {aiEnabled && message.status !== "draft" && (
        <ThreadSummary key={message.id} messageId={message.id} className={clsx(!isAnyPanelVisible ? "sm:pl-16" : "sm:pl-10", "px-4 pb-3 sm:pr-6")} />
      )}
      {/* <div className="px-6">
        <div className="mx-auto w-full max-w-[640px]">
          <SpamScoreDetails
            score={message.spamScore}
            verdict={message.spamVerdict}
            signals={message.spamSignals}
            analysisError={message.spamAnalysisError}
          />
        </div>
      </div> */}
      <ConversationThread
        currentMessageId={message.id}
        position={conversationMessagesFirst ? "after" : "before"}
        messages={thread.messages}
        mailboxId={message.mailboxId}
        currentAccountName={currentAccountName}
        ownAddress={ownAddress}
        ownAddresses={ownAddresses}
        latestMessagesFirst={conversationMessagesFirst}
        showFullRecipientAddresses={showFullRecipientAddresses}
        expandedAll={threadExpanded}
        onExpandedAllChange={setThreadExpanded}
      />
      <article className={chatStyle ? clsx("mailos-chat-backdrop flex px-3 py-3", message.direction === "outbound" ? "justify-end" : "justify-start") : clsx("mailos-thread-card py-4 sm:px-6", !isAnyPanelVisible && "sm:pl-12")}>
        <div className={chatStyle ? clsx("mailos-chat-bubble w-full max-w-[88%] rounded-2xl px-3 sm:max-w-[75%]", message.direction === "outbound" ? "mailos-chat-out rounded-br-md" : "mailos-chat-in rounded-bl-md") : "w-full"}>
          <div className="flex items-start justify-between gap-x-2 gap-y-1 px-4 pb-5 sm:flex-wrap sm:gap-x-3 sm:px-0 sm:pl-4">
            <div className="mailos-chat-head flex min-w-0 items-start gap-3">
              <ContactAvatar
                mailboxId={message.mailboxId}
                address={message.fromAddr}
                name={fromName}
                hasManagedAvatar={message.direction === "inbound"}
                managedAvatarUrl={message.direction === "outbound" && message.mailboxId
                  ? `/api/mailboxes/${message.mailboxId}/avatar`
                  : undefined}
                className="mailos-chat-avatar mt-1 max-sm:h-10 max-sm:w-10"
              />
              <div className="flex-1 min-w-0">
                <p className="text-sm text-neutral-900 mt-1.25 flex flex-row items-center gap-1 w-full  overflow-hidden">
                  <b className="mailos-chat-name whitespace-nowrap">
                    {message.direction === "inbound" ? (
                      <ContactDetailsTrigger
                        mailboxId={message.mailboxId}
                        address={message.fromAddr}
                        name={fromName}
                      />
                    ) : (
                      fromName
                    )}
                  </b>{" "}
                  <span className="hidden sm:block text-neutral-500 text-xs flex-1 overflow-hidden text-ellipsis min-w-0">&lt;{fromAddress}&gt;</span>
                  <span className="mailos-chat-time shrink-0 text-xs text-neutral-500 sm:hidden">{scheduledAt ? messageDate(false) : formatMessageListTimestamp(message.createdAt)}</span>
                  {message.direction === "inbound" && message.status !== "spam" && message.hasUnsubscribe && (
                    <MessageUnsubscribeButton key={message.id} messageId={message.id} />
                  )}
                </p>
                {message.sentByName && <p className="mailos-chat-meta truncate text-xs text-neutral-500">{t("message.sentBy", { name: message.sentByName })}</p>}
                <MessageRecipientsToggle
                  toAddr={message.toAddr}
                  ccAddr={message.ccAddr}
                  bccAddr={message.direction === "outbound" ? message.bccAddr : null}
                  ownAddresses={ownAddresses}
                  open={detailsOpen}
                  onToggle={() => setDetailsOpen((open) => !open)}
                />
              </div>
            </div>
            <div className="mailos-chat-actions-row flex shrink-0 items-center gap-2">
              <p className="hidden text-xs sm:block">{messageDate(true)}</p>
              <ThreadMessageActions
                message={currentThreadMessage}
                mailboxId={message.mailboxId}
                ownAddress={ownAddress}
                ownAddresses={ownAddresses}
                starInMenu
              />
            </div>
          </div>
          <div className="mb-4 px-4 sm:px-0 sm:pl-4 sm:pr-4">
            <SenderCheckNotice
              message={message}
              detailsOpen={detailsOpen}
              onViewDetails={() => setDetailsOpen((open) => !open)}
              announce
            />
          </div>
          {detailsOpen && (
            <div className="mb-4 px-4 sm:px-0 sm:pl-4 sm:pr-4">
              <MessageDetailsPanel message={message} onClose={() => setDetailsOpen(false)} />
            </div>
          )}
          {scheduledAt && <div className="px-4 sm:px-0 sm:pl-10"><ScheduledSendBanner messageId={message.id} scheduledAt={scheduledAt} heldForLimit={data?.heldForLimit} onRescheduled={(next, heldForLimit) => setData((current) => current ? { ...current, scheduledAt: next, heldForLimit } : current)} /></div>}
          <div className="prose max-w-none px-4 text-neutral-900 sm:px-0 sm:pl-16">
            {bodyError ? (
              <div role="alert" className="not-prose rounded-lg border border-neutral-200 bg-neutral-50 p-4">
                <p className="text-sm text-neutral-700">{t("source.loadFailed")}</p>
                <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => void retryBody()}>
                  {t("webhooks.retry")}
                </Button>
              </div>
            ) : bodyPending ? (
              <div aria-busy="true" aria-label={t("common.loading")} className="space-y-3">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-11/12" />
                <Skeleton className="h-4 w-4/5" />
                <Skeleton className="h-4 w-5/6" />
              </div>
            ) : htmlBody ? (
              <EmailHtmlRenderer key={message.id} className="mx-auto" html={htmlBody} autoAllowRemote={remote.autoAllow} onAllowRemote={remote.allowSender} />
            ) : (
              <pre className="whitespace-pre-wrap text-sm text mx-auto">
                {cloudAttachmentResult.content}
              </pre>
            )}
            {quotedHtml && <QuotedEmailToggle html={quotedHtml} autoAllowRemote={remote.autoAllow} onAllowRemote={remote.allowSender} />}
            {bodyDisplay.quotedContent.map((quotedContent) => (
              <PreviousMessage
                key={`${quotedContent.dateLine}-${quotedContent.content.slice(0, 24)}`}
                message={quotedContent}
              />
            ))}
          </div>
          {cloudAttachmentResult.attachments.length > 0 && (
            <section className="mt-8 border-t border-neutral-100 px-4 py-6 sm:px-0 sm:pl-16">
              <h2 className="mb-3 text-sm font-semibold text-neutral-900">
                {t("message.cloudFiles", { count: cloudAttachmentResult.attachments.length })}
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {cloudAttachmentResult.attachments.map((attachment) => (
                  <a
                    key={attachment.id}
                    href={attachment.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-3 rounded-lg border border-neutral-200 p-3 text-left hover:border-blue-200 hover:bg-blue-50/40"
                  >
                    <Cloud className="h-5 w-5 shrink-0 text-blue-600" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-neutral-900">
                        {attachment.filename}
                      </span>
                      <span className="block text-xs text-neutral-500">
                        {t("message.openFrom", { provider: attachment.provider })}
                      </span>
                    </span>
                    <ExternalLink className="h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" />
                    <span className="sr-only"> ({t("common.opensInNewTab")})</span>
                  </a>
                ))}
              </div>
            </section>
          )}
          {attachments.length > 0 && (
            <section className="mt-8 border-t border-neutral-100 px-4 py-6 sm:px-0 sm:pl-16">
              <h2 className="mb-3 text-sm font-semibold text-neutral-900">
                {t("message.attachments", { count: attachments.length })}
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {attachments.map((attachment) => (
                  <MessageAttachmentCard
                    key={attachment.id}
                    attachment={attachment}
                    messageId={message.id}
                    onPreview={setPreviewAttachment}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      </article>
      <ConversationThread
        currentMessageId={message.id}
        position={conversationMessagesFirst ? "before" : "after"}
        messages={thread.messages}
        mailboxId={message.mailboxId}
        currentAccountName={currentAccountName}
        ownAddress={ownAddress}
        ownAddresses={ownAddresses}
        latestMessagesFirst={conversationMessagesFirst}
        showFullRecipientAddresses={showFullRecipientAddresses}
        expandedAll={threadExpanded}
        onExpandedAllChange={setThreadExpanded}
      />
      {chatStyle && message.mailboxId && message.status !== "draft" && (
        <ChatReplyBar
          // Reply to the newest message in the conversation, like answering the last chat message.
          message={latestMessage}
          mailboxId={message.mailboxId}
          ownAddress={ownAddress}
          ownAddresses={ownAddresses}
        />
      )}
      {!chatStyle && message.status !== "draft" && (
        <div className="mt-auto max-sm:sticky max-sm:bottom-0 max-sm:z-20 sm:mt-0">
          <MessageReplyBar
            key={latestMessage.id}
            message={latestMessage}
            mailboxId={message.mailboxId}
            ownAddress={ownAddress}
            ownAddresses={ownAddresses}
            aiEnabled={aiEnabled}
          />
        </div>
      )}
    </div>
      <MessageAttachmentViewer
        attachment={previewAttachment}
        messageId={message.id}
        open={previewAttachment !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewAttachment(null);
        }}
      />
    </div>
  </>
  );
}
