import { and, eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { domains, mailboxAliases, mailboxes } from "@/db/schema";
import { deleteEmailRoutingRuleForAddress, ensureEmailRoutingRuleToWorker } from "@/lib/cloudflare-api";
import { normalizeRecipientLocalPart } from "@/lib/email/recipient-address";
import type { MailboxDomainAddressInput } from "./domain-addresses-types";
import type { SendingProvider } from "@/lib/email/outbound-provider-types";
import type { CfEmailRoutingRuleChange } from "@/lib/cloudflare-api.types";

type SenderOption = { address: string; provider: SendingProvider };
const uniqueSenders = (senders: SenderOption[]) => [...new Map(senders.map((sender) => [sender.address, sender])).values()];

async function getMailboxAliasSenderOptions(
	db: AppDatabase,
	mailboxId: string,
): Promise<SenderOption[]> {
	const aliases = await db
		.select({ localPart: mailboxAliases.localPart, hostname: domains.hostname, provider: domains.sendingProvider })
		.from(mailboxAliases)
		.innerJoin(domains, eq(mailboxAliases.domainId, domains.id))
		.where(eq(mailboxAliases.mailboxId, mailboxId));
	return aliases.map((alias) => ({ address: `${alias.localPart}@${alias.hostname}`.toLowerCase(), provider: alias.provider }));
}

export async function getMailboxAliasAddresses(db: AppDatabase, mailboxId: string): Promise<string[]> {
	return (await getMailboxAliasSenderOptions(db, mailboxId)).map((sender) => sender.address);
}

/** The exact authorized addresses, with non-secret delivery provider metadata for UI hints. */
export async function getMailboxDomainSenderOptions(
	db: AppDatabase,
	mailbox: MailboxDomainAddressInput,
): Promise<SenderOption[]> {
	const [primaryDomain] = await db
		.select({ hostname: domains.hostname, userId: domains.userId, provider: domains.sendingProvider })
		.from(domains)
		.where(eq(domains.id, mailbox.domainId))
		.limit(1);
	if (!primaryDomain) return [];

	const primaryAddress = { address: `${mailbox.localPart}@${primaryDomain.hostname}`.toLowerCase(), provider: primaryDomain.provider };
	const aliasAddresses = await getMailboxAliasSenderOptions(db, mailbox.id);
	if (!mailbox.useAllDomains) {
		return uniqueSenders([primaryAddress, ...aliasAddresses]);
	}

	const availableDomains = await db
		.select({ id: domains.id, hostname: domains.hostname, provider: domains.sendingProvider })
		.from(domains)
		.where(and(eq(domains.userId, primaryDomain.userId), eq(domains.status, "active")));
	const assignedMailboxes = await db
		.select({ id: mailboxes.id, domainId: mailboxes.domainId, localPart: mailboxes.localPart })
		.from(mailboxes);
	const assignedAliases = await db
		.select({
			mailboxId: mailboxAliases.mailboxId,
			domainId: mailboxAliases.domainId,
			localPart: mailboxAliases.localPart,
		})
		.from(mailboxAliases);
	const normalizedLocalPart = normalizeRecipientLocalPart(mailbox.localPart);
	const assignedDomainIds = new Set(
		[
			...assignedMailboxes.filter(
				(item) => item.id !== mailbox.id && normalizeRecipientLocalPart(item.localPart) === normalizedLocalPart,
			),
			...assignedAliases.filter(
				(item) => item.mailboxId !== mailbox.id && normalizeRecipientLocalPart(item.localPart) === normalizedLocalPart,
			),
		].map((item) => item.domainId),
	);

	return uniqueSenders([
		primaryAddress,
		...availableDomains
			.filter((domain) => domain.id !== mailbox.domainId && !assignedDomainIds.has(domain.id))
			.map((domain) => ({ address: `${mailbox.localPart}@${domain.hostname}`.toLowerCase(), provider: domain.provider })),
		...aliasAddresses,
	]);
}

export async function getMailboxDomainAddresses(db: AppDatabase, mailbox: MailboxDomainAddressInput): Promise<string[]> {
	return (await getMailboxDomainSenderOptions(db, mailbox)).map((sender) => sender.address);
}

export async function ensureMailboxDomainRouting(
	env: CloudflareEnv,
	db: AppDatabase,
	mailbox: MailboxDomainAddressInput,
	changes?: CfEmailRoutingRuleChange[],
): Promise<void> {
	const addresses = await getMailboxDomainAddresses(db, mailbox);
	if (addresses.length === 0) return;
	const [primaryDomain] = await db
		.select({ userId: domains.userId })
		.from(domains)
		.where(eq(domains.id, mailbox.domainId))
		.limit(1);
	if (!primaryDomain) return;
	const availableDomains = await db
		.select({ hostname: domains.hostname, zoneId: domains.zoneId, receivingProvider: domains.receivingProvider })
		.from(domains)
		.where(eq(domains.userId, primaryDomain.userId));
	const domainsByHostname = new Map(availableDomains.map((domain) => [domain.hostname.toLowerCase(), domain]));

	// Wait for every request before a caller rolls back a failed attempt.
	const results = await Promise.allSettled(
		addresses.map(async (address) => {
			const hostname = address.slice(address.lastIndexOf("@") + 1);
			const domain = domainsByHostname.get(hostname);
			// Worker routes only matter when Cloudflare is what receives this domain's mail.
			if (domain && domain.receivingProvider === "cloudflare") await ensureEmailRoutingRuleToWorker(env, domain.zoneId, address, changes);
		}),
	);
	const failure = results.find((result) => result.status === "rejected");
	if (failure?.status === "rejected") throw failure.reason;
}

export async function removeMailboxDomainRouting(
	env: CloudflareEnv,
	db: AppDatabase,
	mailbox: MailboxDomainAddressInput,
): Promise<void> {
	const addresses = await getMailboxDomainAddresses(db, mailbox);
	if (addresses.length === 0) return;
	const [primaryDomain] = await db
		.select({ userId: domains.userId })
		.from(domains)
		.where(eq(domains.id, mailbox.domainId))
		.limit(1);
	if (!primaryDomain) return;
	const availableDomains = await db
		.select({ hostname: domains.hostname, zoneId: domains.zoneId })
		.from(domains)
		.where(eq(domains.userId, primaryDomain.userId));
	const domainsByHostname = new Map(availableDomains.map((domain) => [domain.hostname.toLowerCase(), domain]));

	await Promise.all(
		addresses.map(async (address) => {
			const hostname = address.slice(address.lastIndexOf("@") + 1);
			const domain = domainsByHostname.get(hostname);
			if (domain) await deleteEmailRoutingRuleForAddress(env, domain.zoneId, address);
		}),
	);
}
