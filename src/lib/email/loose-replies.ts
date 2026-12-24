import { and, desc, eq, gte, inArray, isNotNull, lt, lte, notInArray, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { jmapChanges, messages } from "@/db/schema";
import { containsAddress } from "@/db/sql";
import { getEmailAddress, getEmailAddressList } from "@/lib/email/address";
import { answersSubject } from "@/lib/email/reply-subject";
import { normalizeMessageId } from "@/lib/email/thread-lookup";

type Db = ReturnType<typeof getDb>;

const DAY = 24 * 60 * 60 * 1000;
/** People answer old mail, but a match by subject gets less certain with time. */
const MAX_AGE_DAYS = 180;

export type SentOriginalInput = { mailboxId: string; senderAddress: string; subject: string | null; receivedAt: Date };

/**
 * Resend, Amazon SES, Mailjet and others replace the Message-ID of the mail they deliver, so a reply names an
 * id MailOS never saw. The original is then the newest email this mailbox sent to that person under the same subject.
 */
export async function findSentOriginal(db: Db, input: SentOriginalInput): Promise<{ id: string; threadId: string | null } | null> {
	const sender = getEmailAddress(input.senderAddress).toLowerCase();
	if (!sender || !input.subject?.trim()) return null;
	const rows = await db
		.select({ id: messages.id, threadId: messages.threadId, subject: messages.subject, toAddr: messages.toAddr, ccAddr: messages.ccAddr, bccAddr: messages.bccAddr })
		.from(messages)
		.where(and(
			eq(messages.mailboxId, input.mailboxId),
			eq(messages.direction, "outbound"),
			eq(messages.status, "sent"),
			// A minute of slack: the sent copy is dated by this server, the reply by its arrival.
			lte(messages.createdAt, new Date(input.receivedAt.getTime() + 60_000)),
			gte(messages.createdAt, new Date(input.receivedAt.getTime() - MAX_AGE_DAYS * DAY)),
			or(containsAddress(messages.toAddr, sender), containsAddress(messages.ccAddr, sender), containsAddress(messages.bccAddr, sender)),
		))
		.orderBy(desc(messages.createdAt))
		.limit(100);
	const original = rows.find((row) => answersSubject(input.subject, row.subject)
		&& [row.toAddr, row.ccAddr, row.bccAddr].some((list) => getEmailAddressList(list).some((address) => address.toLowerCase() === sender)));
	return original ? { id: original.id, threadId: original.threadId } : null;
}

type LooseReply = Pick<typeof messages.$inferSelect, "id" | "mailboxId" | "threadId" | "providerMessageId" | "fromAddr" | "subject" | "spamVerdict" | "spamAnalysisError" | "createdAt">;

/** A forged sender and a guessed subject must not get mail into a private conversation, so doubtful mail stays apart. */
export function trustedForSubjectMatch(verdict: string | null | undefined, analysisError?: string | null): boolean {
	return !analysisError && (!verdict || verdict === "inbox");
}

/**
 * A reply that opens its conversation is missing the email it answers. Moves it, with everything that followed
 * it, into the conversation of that email. A reply with something before it is left where it is.
 */
export async function joinLooseReply(db: Db, reply: LooseReply): Promise<string | null> {
	if (!reply.mailboxId || !reply.threadId || !trustedForSubjectMatch(reply.spamVerdict, reply.spamAnalysisError)) return null;
	// Any other thread id means the answered email was known once and has been deleted since: that is not a loose reply.
	if (reply.threadId !== normalizeMessageId(reply.providerMessageId)) return null;
	const [before] = await db
		.select({ id: messages.id })
		.from(messages)
		.where(and(eq(messages.mailboxId, reply.mailboxId), eq(messages.threadId, reply.threadId), lt(messages.createdAt, reply.createdAt)))
		.limit(1);
	if (before) return null;
	const original = await findSentOriginal(db, { mailboxId: reply.mailboxId, senderAddress: reply.fromAddr, subject: reply.subject, receivedAt: reply.createdAt });
	if (!original?.threadId || original.threadId === reply.threadId) return null;
	await db.update(messages).set({ threadId: original.threadId }).where(and(eq(messages.mailboxId, reply.mailboxId), eq(messages.threadId, reply.threadId)));
	// The update is logged under the new conversation only; mail apps also have to drop the old one.
	await db.insert(jmapChanges).values({ mailboxId: reply.mailboxId, objectType: "email", objectId: reply.id, threadId: reply.threadId, change: "updated" });
	return original.threadId;
}

/** Daily: replies that arrived before MailOS matched them by subject join their conversation too. */
export async function joinLooseReplies(env: CloudflareEnv, now = new Date()): Promise<number> {
	const db = getDb(env);
	const replies = await db
		.select({
			id: messages.id, mailboxId: messages.mailboxId, threadId: messages.threadId, providerMessageId: messages.providerMessageId,
			fromAddr: messages.fromAddr, subject: messages.subject, spamVerdict: messages.spamVerdict, spamAnalysisError: messages.spamAnalysisError, createdAt: messages.createdAt,
		})
		.from(messages)
		.where(and(
			eq(messages.direction, "inbound"),
			isNotNull(messages.inReplyTo),
			isNotNull(messages.threadId),
			notInArray(messages.status, ["spam", "trash"]),
			gte(messages.createdAt, new Date(now.getTime() - MAX_AGE_DAYS * DAY)),
		))
		.orderBy(desc(messages.createdAt))
		.limit(500);
	const starts = new Map<string, number>();
	const threadIds = [...new Set(replies.map((reply) => reply.threadId!))];
	for (let index = 0; index < threadIds.length; index += 80) {
		const rows = await db
			.select({ mailboxId: messages.mailboxId, threadId: messages.threadId, start: sql<number>`min(${messages.createdAt})`.mapWith(messages.createdAt) })
			.from(messages)
			.where(inArray(messages.threadId, threadIds.slice(index, index + 80)))
			.groupBy(messages.mailboxId, messages.threadId);
		for (const row of rows) starts.set(`${row.mailboxId}:${row.threadId}`, new Date(row.start).getTime());
	}
	let joined = 0;
	for (const reply of replies) {
		if (starts.get(`${reply.mailboxId}:${reply.threadId}`) !== reply.createdAt.getTime()) continue;
		// One reply that fails must not keep the others apart.
		const threadId = await joinLooseReply(db, reply).catch((error) => {
			console.error(`Reply matching failed for ${reply.id}`, error);
			return null;
		});
		if (threadId) joined += 1;
	}
	return joined;
}
