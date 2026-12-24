import type { getDb } from "@/db";
import { normalizeEmailAddress } from "@/lib/email/address";
import type { ApiAuthResult } from "@/lib/api/key-auth-types";
import { hasMailboxPermission, listAccessibleMailboxes } from "@/lib/mailboxes/access";
import { getMailboxDomainAddresses } from "@/lib/mailboxes/domain-addresses";

/**
 * The mailbox a request without `mailboxId` sends from: the one mailbox this key may use, with
 * permission to send, that owns the `from` address. Null when there is none, or more than one.
 */
export async function findSendMailboxId(db: ReturnType<typeof getDb>, auth: Pick<ApiAuthResult, "user" | "mailboxIds">, from: string): Promise<string | null> {
	const address = normalizeEmailAddress(from);
	const candidates = (await listAccessibleMailboxes(db, auth.user)).filter((mailbox) =>
		(!auth.mailboxIds || auth.mailboxIds.includes(mailbox.id)) && hasMailboxPermission(mailbox.permission, "send_on_behalf"));
	const primary = candidates.find((mailbox) => `${mailbox.localPart}@${mailbox.hostname}`.toLowerCase() === address);
	if (primary) return primary.id;
	const matches: string[] = [];
	for (const mailbox of candidates) {
		if ((await getMailboxDomainAddresses(db, mailbox)).includes(address)) matches.push(mailbox.id);
	}
	return matches.length === 1 ? matches[0] : null;
}
