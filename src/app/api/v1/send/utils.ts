import { eq } from "drizzle-orm";
import type { getDb } from "@/db";
import { domains, mailboxAliases } from "@/db/schema";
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
	// Working out every address of a mailbox takes several queries, so only do it for mailboxes that can match.
	const at = address.lastIndexOf("@");
	const localPart = address.slice(0, at);
	const aliases = await db
		.select({ mailboxId: mailboxAliases.mailboxId, localPart: mailboxAliases.localPart })
		.from(mailboxAliases)
		.innerJoin(domains, eq(mailboxAliases.domainId, domains.id))
		.where(eq(domains.hostname, address.slice(at + 1)));
	const aliasOwners = new Set(aliases.filter((alias) => alias.localPart.toLowerCase() === localPart).map((alias) => alias.mailboxId));
	const matches: string[] = [];
	for (const mailbox of candidates) {
		if (!aliasOwners.has(mailbox.id) && !(mailbox.useAllDomains && mailbox.localPart.toLowerCase() === localPart)) continue;
		if ((await getMailboxDomainAddresses(db, mailbox)).includes(address)) matches.push(mailbox.id);
	}
	return matches.length === 1 ? matches[0] : null;
}
