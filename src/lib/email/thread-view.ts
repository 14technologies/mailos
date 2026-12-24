import { and, asc, eq, inArray, isNull, ne, notInArray, or } from "drizzle-orm";
import { getDb } from "@/db";
import { messageAttachments, messages } from "@/db/schema";
import { getContactAvatarMap, getContactDisplayNameMap } from "@/lib/contacts/service";
import { getSenderDisplayName } from "@/lib/contacts/utils";
import { getFirstEmailAddressEntry, normalizeEmailAddress } from "@/lib/email/address";
import { joinLooseReply } from "@/lib/email/loose-replies";
import { getMailboxAccessLevel } from "@/lib/mailboxes/access";
import { getSentByNames } from "@/lib/mailboxes/sent-by";
import type { SessionUser } from "@/lib/auth/types";

/**
 * The conversation a message belongs to: every stored message in the same
 * mailbox sharing its thread id, oldest first. Drafts and trashed messages are
 * left out, matching what threaded clients show. Bodies come along so the
 * reader can expand any message without another round trip.
 */
/** The R2 key is an internal pointer and never leaves the server. */
function withoutRawKey<T extends { rawR2Key: string | null }>(row: T): Omit<T, "rawR2Key"> {
	const copy: Partial<T> = { ...row };
	delete copy.rawR2Key;
	return copy as Omit<T, "rawR2Key">;
}

export async function getMessageThreadForUser(env: CloudflareEnv, user: SessionUser, messageId: string) {
	const db = getDb(env);
	const [message] = await db
		.select({
			mailboxId: messages.mailboxId, userId: messages.userId, threadId: messages.threadId, direction: messages.direction,
			inReplyTo: messages.inReplyTo, fromAddr: messages.fromAddr, subject: messages.subject, createdAt: messages.createdAt,
		})
		.from(messages)
		.where(eq(messages.id, messageId))
		.limit(1);
	if (!message?.mailboxId) return null;
	const access = await getMailboxAccessLevel(db, user, message.mailboxId, { adminView: true });
	if (!access?.canRead) return null;

	const loadThread = (threadId: string | null) => threadId
		? db
				.select()
				.from(messages)
				.where(
					and(
						eq(messages.mailboxId, message.mailboxId),
						eq(messages.threadId, threadId),
						notInArray(messages.status, ["draft", "trash"]),
						// Spam stays out of a conversation unless it is the message being opened.
						or(ne(messages.status, "spam"), eq(messages.id, messageId)),
					),
				)
				.orderBy(asc(messages.createdAt))
				.limit(200)
		: db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
	let threadId = message.threadId;
	let rows = await loadThread(threadId);
	if (rows.length === 1 && message.direction === "inbound" && message.inReplyTo) {
		// A reply that stands alone was not matched when it arrived. Reading still works if this fails.
		const joined = await joinLooseReply(db, message).catch(() => null);
		if (joined) rows = await loadThread(threadId = joined);
	}

	const ids = rows.map((row) => row.id);
	const attachmentRows = ids.length
		? await db
				.select({
					id: messageAttachments.id,
					messageId: messageAttachments.messageId,
					filename: messageAttachments.filename,
					type: messageAttachments.contentType,
					size: messageAttachments.size,
					disposition: messageAttachments.disposition,
					contentId: messageAttachments.contentId,
				})
				.from(messageAttachments)
				.where(and(inArray(messageAttachments.messageId, ids), isNull(messageAttachments.trashedAt)))
		: [];
	const attachmentsByMessage = new Map<string, typeof attachmentRows>();
	for (const attachment of attachmentRows) {
		const list = attachmentsByMessage.get(attachment.messageId) ?? [];
		list.push(attachment);
		attachmentsByMessage.set(attachment.messageId, list);
	}

	const contactMap = await getContactDisplayNameMap(
		env,
		message.userId,
		rows.flatMap((row) => [row.fromAddr, getFirstEmailAddressEntry(row.toAddr)]),
	);
	const contactAvatarMap = await getContactAvatarMap(
		env,
		message.userId,
		rows.map((row) => row.fromAddr),
	);

	const sentByNames = await getSentByNames(db, message.mailboxId, rows.filter((row) => row.direction === "outbound").map((row) => row.id));

	return {
		threadId,
		messages: rows.map((row) => ({
			...withoutRawKey(row),
			fromContactName: getSenderDisplayName(row.fromAddr, contactMap.get(normalizeEmailAddress(row.fromAddr))),
			fromContactHasAvatar: contactAvatarMap.get(normalizeEmailAddress(row.fromAddr)) ?? false,
			toContactName:
				contactMap.get(normalizeEmailAddress(getFirstEmailAddressEntry(row.toAddr)))?.displayName ?? null,
			sentByName: sentByNames.get(row.id) ?? null,
			attachments: attachmentsByMessage.get(row.id) ?? [],
		})),
	};
}
