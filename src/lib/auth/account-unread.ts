import { and, count, eq, inArray, isNull, lte, or } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { messages } from "@/db/schema";
import { listAccessibleMailboxIds } from "@/lib/mailboxes/access";
import type { SessionUser } from "@/lib/auth/types";

/**
 * Unread messages in the inbox of every mailbox the user can read: the number
 * the account switcher shows next to each signed-in account. It follows the
 * same rules as the Inbox count (inbound, received, not filed in a folder,
 * not snoozed).
 */
export async function countInboxUnread(db: AppDatabase, user: Pick<SessionUser, "id" | "email" | "role">): Promise<number> {
	const mailboxIds = await listAccessibleMailboxIds(db, user);
	const owner = mailboxIds.length > 0 ? inArray(messages.mailboxId, mailboxIds) : eq(messages.userId, user.id);
	const [row] = await db
		.select({ total: count() })
		.from(messages)
		.where(and(
			owner,
			eq(messages.direction, "inbound"),
			eq(messages.status, "received"),
			isNull(messages.folderId),
			eq(messages.read, false),
			or(isNull(messages.snoozedUntil), lte(messages.snoozedUntil, new Date())),
		));
	return Number(row?.total ?? 0);
}
