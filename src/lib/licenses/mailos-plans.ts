// MailOS plans are sold and licensed by 14technologies.com (Fourteen Store & Licensing).
// Prices and checkout live on that store: Pro is sold yearly or for life, Team yearly.
// MailOS only links to it and verifies the signed license replies.

/** The store and license server. Override with the FOURTEEN_LICENSE_SERVER Worker variable. */
export const FOURTEEN_STORE_URL = "https://14technologies.com";

/**
 * The store's Ed25519 public key (kid = first 8 hex chars of its SHA-256). Built in so
 * licences activate with no setup; it is public by design and can only verify replies,
 * never sign them. A self-run store overrides it with FOURTEEN_LICENSE_PUBLIC_KEY.
 */
export const FOURTEEN_STORE_PUBLIC_KEY = "ZkYXlff5EQlWk1TB2UTWIkIKuUkWKGFREzPQaRTNF7U=";

/** Mailboxes (addresses) an installation may have without a license. */
export const FREE_MAILBOX_LIMIT = 10;
/** Other Free limits: one login, one domain, 1 GB Drive per person, no AI assistant. */
export const FREE_ACCOUNT_LIMIT = 1;
export const FREE_DOMAIN_LIMIT = 1;
export const FREE_DRIVE_BYTES = 1024 ** 3;
const GIB = 1024 ** 3;

export const MAILOS_PLANS = {
	pro: {
		name: "MailOS Pro",
		/** Product slug in Store → Products on 14technologies.com. Keep it fixed after launch. */
		product: "mailos-pro",
		/** Accounts (separate logins) a Pro license allows. */
		seats: 10,
		/** Mailboxes a Pro license allows. */
		mailboxes: 50,
		domains: 3,
		driveBytes: 25 * GIB,
	},
	team: {
		name: "MailOS Team",
		product: "mailos-team",
		/** null = unlimited accounts. */
		seats: null as number | null,
		/** null = unlimited mailboxes. */
		mailboxes: null as number | null,
		domains: null as number | null,
		driveBytes: 100 * GIB,
	},
} as const;

export type MailosPlan = keyof typeof MAILOS_PLANS;

export type MailosPlanTerm = "yearly" | "lifetime";

/** The checkout on 14technologies.com with this plan already chosen. Team is sold yearly only. */
export function checkoutUrlFor(plan: MailosPlan, term: MailosPlanTerm = "yearly"): string {
	return `${FOURTEEN_STORE_URL}/checkout/?product=${MAILOS_PLANS[plan].product}&plan=${term}`;
}

export function planForProduct(product: unknown): MailosPlan | null {
	if (product === MAILOS_PLANS.pro.product) return "pro";
	if (product === MAILOS_PLANS.team.product) return "team";
	return null;
}
