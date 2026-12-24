import { and, eq, inArray, notLike } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { mailboxes, outboundJobs, users } from "@/db/schema";

/** D1 binds at most 100 parameters per statement. */
const MAX_IDS = 90;

/**
 * Who sent each of these messages from a shared inbox, by message id. Empty for a personal inbox,
 * where the address already says it. Read from the send jobs, so imported mail and automatic
 * replies, which no member wrote, are left out.
 */
export async function getSentByNames(db: AppDatabase, mailboxId: string, messageIds: string[]): Promise<Map<string, string>> {
	const names = new Map<string, string>();
	if (!messageIds.length) return names;
	const [mailbox] = await db.select({ type: mailboxes.type }).from(mailboxes).where(eq(mailboxes.id, mailboxId)).limit(1);
	if (mailbox?.type !== "shared") return names;
	for (let start = 0; start < messageIds.length; start += MAX_IDS) {
		const rows = await db
			.select({ messageId: outboundJobs.messageId, name: users.name, email: users.email })
			.from(outboundJobs)
			.innerJoin(users, eq(outboundJobs.userId, users.id))
			.where(and(
				inArray(outboundJobs.messageId, messageIds.slice(start, start + MAX_IDS)),
				notLike(outboundJobs.payload, '%"Auto-Submitted":"auto-replied"%'),
			));
		for (const row of rows) if (row.messageId) names.set(row.messageId, row.name.trim() || row.email);
	}
	return names;
}
