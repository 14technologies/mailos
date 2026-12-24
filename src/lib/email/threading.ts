import { and, asc, desc, eq, inArray, ne, notInArray, or } from "drizzle-orm";
import type { getDb } from "@/db";
import { messages } from "@/db/schema";
import { containsAddress } from "@/db/sql";
import { newId } from "@/lib/ids";
import type { ResolveThreadInput } from "@/lib/email/threading-types";
import { findSentOriginal } from "@/lib/email/loose-replies";
import { normalizeMessageId, selectThreadLookupIds } from "@/lib/email/thread-lookup";

export { normalizeMessageId } from "@/lib/email/thread-lookup";

type Db = ReturnType<typeof getDb>;

/** A References header is a whitespace (occasionally comma) separated list of Message-IDs. */
export function parseMessageIdList(value: string | null | undefined): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const token of (value ?? "").split(/[\s,]+/)) {
		const id = normalizeMessageId(token);
		if (!id || seen.has(id)) continue;
		seen.add(id);
		result.push(id);
	}
	return result;
}

export function formatMessageIdHeader(ids: string[]): string {
	return ids.map((id) => `<${id}>`).join(" ");
}

/**
 * The References line a reply should carry: the parent's own chain followed by
 * the parent itself. Long chains keep the root and the most recent ancestors,
 * which is what mail clients use to reconstruct a conversation.
 */
export function buildReplyReferences(parentReferences: string[], parentMessageId: string | null): string[] {
	const ids = [...parentReferences];
	const parent = normalizeMessageId(parentMessageId);
	if (parent && !ids.includes(parent)) ids.push(parent);
	const MAX = 30;
	if (ids.length <= MAX) return ids;
	return [ids[0], ...ids.slice(ids.length - (MAX - 1))];
}

/**
 * Work out which conversation a message belongs to. A reply names its parent in
 * In-Reply-To or References; if that parent is stored in the same mailbox, the
 * new message joins the parent's thread, and failing that the thread of the email
 * the sender was sent under the same subject. Otherwise it starts a thread keyed by
 * its own Message-ID so later replies can find it.
 */
export async function resolveThreadId(db: Db, input: ResolveThreadInput): Promise<string> {
	const candidates = selectThreadLookupIds(input.inReplyTo, input.references ?? []);

	if (input.mailboxId && candidates.length > 0) {
		// Stored Message-IDs may or may not include their angle brackets.
		const variants = candidates.flatMap((id) => [id, `<${id}>`]);
		const [parent] = await db
			.select({ threadId: messages.threadId, providerMessageId: messages.providerMessageId })
			.from(messages)
			.where(and(eq(messages.mailboxId, input.mailboxId), inArray(messages.providerMessageId, variants)))
			.orderBy(asc(messages.createdAt))
			.limit(1);
		if (parent) {
			const threadId = parent.threadId ?? normalizeMessageId(parent.providerMessageId) ?? newId("thr");
			// In-Reply-To is attacker-controlled, so an inbound message only joins a conversation
			// that its sender already takes part in.
			if (!input.senderAddress || await isThreadParticipant(db, input.mailboxId, threadId, input.senderAddress)) return threadId;
			return newId("thr");
		}
		if (input.senderAddress && input.subject) {
			// The answered email may be deleted while its conversation, which carries its id, is still here.
			const [rest] = await db.select({ threadId: messages.threadId }).from(messages).where(and(eq(messages.mailboxId, input.mailboxId), inArray(messages.threadId, candidates))).limit(1);
			if (rest?.threadId) return await isThreadParticipant(db, input.mailboxId, rest.threadId, input.senderAddress) ? rest.threadId : newId("thr");
			const original = await findSentOriginal(db, { mailboxId: input.mailboxId, senderAddress: input.senderAddress, subject: input.subject, receivedAt: input.receivedAt ?? new Date() });
			if (original?.threadId) return original.threadId;
		}
	}

	const own = normalizeMessageId(input.messageId);
	// A Message-ID that is already some stored thread's id must not pull this message into it.
	if (own && input.mailboxId && input.senderAddress) {
		const [taken] = await db.select({ id: messages.id }).from(messages).where(and(eq(messages.mailboxId, input.mailboxId), eq(messages.threadId, own))).limit(1);
		if (taken) return newId("thr");
	}
	return own ?? newId("thr");
}

export type ReplyParent = { inReplyTo: string | null; references: string[]; threadId: string | null };

/**
 * The stored message a reply answers, within one mailbox. An AI app or the API may name it by its
 * Message-ID, by its MailOS id, or only by the conversation; then the newest message there counts.
 * A mailbox can hold the same email twice (sent to two of its addresses): the copy in the given conversation wins.
 */
export async function findReplyParent(db: Db, mailboxId: string, reply: { inReplyTo?: string | null; threadId?: string | null }): Promise<ReplyParent | null> {
	const id = normalizeMessageId(reply.inReplyTo);
	const match = id
		? or(eq(messages.id, id), inArray(messages.providerMessageId, [id, `<${id}>`]))
		: reply.threadId ? eq(messages.threadId, reply.threadId) : null;
	if (!match) return null;
	const copies = await db
		.select({ providerMessageId: messages.providerMessageId, references: messages.references, threadId: messages.threadId, status: messages.status })
		.from(messages)
		.where(and(eq(messages.mailboxId, mailboxId), notInArray(messages.status, ["draft", "template", "queued", "failed"]), match))
		.orderBy(desc(messages.createdAt))
		.limit(id ? 20 : 1);
	const parent = copies.find((copy) => reply.threadId && copy.threadId === reply.threadId)
		?? copies.find((copy) => copy.status !== "spam" && copy.status !== "trash")
		?? copies[0];
	if (!parent) return null;
	const inReplyTo = normalizeMessageId(parent.providerMessageId);
	return {
		inReplyTo,
		references: buildReplyReferences(parseMessageIdList(parent.references), inReplyTo),
		threadId: parent.threadId ?? inReplyTo,
	};
}

async function isThreadParticipant(db: Db, mailboxId: string, threadId: string, address: string): Promise<boolean> {
	const [match] = await db
		.select({ id: messages.id })
		.from(messages)
		.where(and(
			eq(messages.mailboxId, mailboxId),
			eq(messages.threadId, threadId),
			// Spam with a forged sender must not open the conversation to the address it wants answers at.
			ne(messages.status, "spam"),
			or(
				containsAddress(messages.fromAddr, address),
				containsAddress(messages.toAddr, address),
				containsAddress(messages.ccAddr, address),
				containsAddress(messages.replyTo, address),
			),
		))
		.limit(1);
	return Boolean(match);
}
