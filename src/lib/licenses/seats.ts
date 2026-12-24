import { count, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domains, mailboxes, users } from "@/db/schema";
import { getLicenseEntitlements } from "./service";
import { FREE_DOMAIN_LIMIT, FREE_DRIVE_BYTES, FREE_MAILBOX_LIMIT, MAILOS_PLANS } from "./mailos-plans";
import type { LicensePlan, PlanUsage } from "./types";

/** Enabled accounts occupy a seat; the primary admin is one of them. */
export async function countUsedAccountSeats(env: CloudflareEnv): Promise<number> {
	const [row] = await getDb(env).select({ total: count() }).from(users).where(eq(users.disabled, false));
	return row?.total ?? 0;
}

async function countMailboxes(env: CloudflareEnv): Promise<number> {
	const [row] = await getDb(env).select({ total: count() }).from(mailboxes);
	return row?.total ?? 0;
}

async function countDomains(env: CloudflareEnv): Promise<number> {
	const [row] = await getDb(env).select({ total: count() }).from(domains);
	return row?.total ?? 0;
}

/** Mailboxes allowed by a plan: 10 free, 50 with Pro, unlimited (null) with Team. */
function mailboxLimit(plan: LicensePlan): number | null {
	return plan === "community" ? FREE_MAILBOX_LIMIT : MAILOS_PLANS[plan].mailboxes;
}

/** Domains allowed by a plan: 1 free, 3 with Pro, unlimited (null) with Team. */
function domainLimit(plan: LicensePlan): number | null {
	return plan === "community" ? FREE_DOMAIN_LIMIT : MAILOS_PLANS[plan].domains;
}

const HOW_TO_UPGRADE = "The primary admin can upgrade under Admin → Licenses.";

/** Ends a limit message with the plan that lifts it. */
function upgradeHint(plan: LicensePlan): string {
	return `${plan === "pro" ? "MailOS Team has no limit." : "MailOS Pro and Team include more."} ${HOW_TO_UPGRADE}`;
}

/** Returns an error message when no seat is free for one more enabled account, otherwise null. */
export async function getAccountSeatError(env: CloudflareEnv): Promise<string | null> {
	const { plan, accountSeatLimit } = await getLicenseEntitlements(env);
	if (accountSeatLimit === null || (await countUsedAccountSeats(env)) < accountSeatLimit) return null;
	return plan === "community"
		? `The free plan includes one login. ${upgradeHint(plan)}`
		: `Your plan includes ${accountSeatLimit} logins and all are in use. Disable an account to free one. ${upgradeHint(plan)}`;
}

/** Returns an error message when one more domain would exceed the plan, otherwise null. */
export async function getDomainLimitError(env: CloudflareEnv): Promise<string | null> {
	const { plan } = await getLicenseEntitlements(env);
	const limit = domainLimit(plan);
	if (limit === null || (await countDomains(env)) < limit) return null;
	return `Your plan includes ${limit} domain${limit === 1 ? "" : "s"}. ${upgradeHint(plan)}`;
}

/** Drive storage per person allowed by the plan: 1 GB free, 25 GB Pro, 100 GB Team. */
export async function getPlanDriveBytes(env: CloudflareEnv): Promise<number> {
	const { plan } = await getLicenseEntitlements(env);
	return plan === "community" ? FREE_DRIVE_BYTES : MAILOS_PLANS[plan].driveBytes;
}

/** Returns an error message when one more mailbox would exceed the plan, otherwise null. */
export async function getMailboxLimitError(env: CloudflareEnv): Promise<string | null> {
	const { plan } = await getLicenseEntitlements(env);
	const limit = mailboxLimit(plan);
	if (limit === null || (await countMailboxes(env)) < limit) return null;
	return `Your plan includes ${limit} mailboxes and all are in use. ${upgradeHint(plan)}`;
}

/** What is used of the plan in effect. After a downgrade `used` can be higher than the limit: nothing is removed. */
export async function getPlanUsage(env: CloudflareEnv): Promise<PlanUsage> {
	const [{ plan, accountSeatLimit }, mailboxesUsed, loginsUsed, domainsUsed] = await Promise.all([
		getLicenseEntitlements(env),
		countMailboxes(env),
		countUsedAccountSeats(env),
		countDomains(env),
	]);
	return {
		mailboxes: { used: mailboxesUsed, limit: mailboxLimit(plan) },
		logins: { used: loginsUsed, limit: accountSeatLimit },
		domains: { used: domainsUsed, limit: domainLimit(plan) },
	};
}
