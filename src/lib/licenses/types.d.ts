import type { licenseSettings } from "@/db/schema";

export type LicensePlan = "community" | "pro" | "team";

export type LicenseState = "inactive" | "active" | "invalid" | "expired" | "deactivated";

export type PaymugLicenseAction = "activate" | "validate" | "deactivate";

export type PaymugLicenseResponse = {
	valid: boolean;
	/** False when the reply does not belong to this request (another site, installation or nonce). */
	matches: boolean;
	state: Exclude<LicenseState, "inactive">;
	plan?: string;
	seatLimit?: number | null;
	/** The license server's signed reply as JSON ({token, signature}); lets other services verify this install's license. */
	proof?: string;
};

export type StoredLicense = typeof licenseSettings.$inferSelect;

export type LicenseLifetime = {
	active: boolean;
	state: LicenseState;
	/** End date of a yearly plan; null for lifetime plans and when the store's reply is not saved yet. */
	expiresAt: Date | null;
	/** When paid features pause if the plan is not renewed. */
	pausesAt: Date | null;
	lifetime: boolean;
	/** The admin should enter the key once, so MailOS knows the end date and can renew by itself. */
	needsCheck: boolean;
};

export type LicenseStatus = LicenseLifetime & {
	/** The plan in effect; "community" is the free plan. */
	plan: LicensePlan;
	/** The plan the license is for, also while it is paused. */
	licensedPlan: LicensePlan;
	features: string[];
	/** Account seats; null is unlimited. */
	seatLimit: number | null;
	instanceId: string;
	instanceUrl: string | null;
	/** The key is saved (encrypted), so MailOS checks the license every day. */
	keySaved: boolean;
	activatedAt: Date | null;
	validatedAt: Date | null;
};

export type PlanUsageItem = { used: number; limit: number | null };

/** What the installation uses of its plan; a null limit is unlimited. */
export type PlanUsage = { mailboxes: PlanUsageItem; logins: PlanUsageItem; domains: PlanUsageItem };

export type LicenseEntitlements = {
	plan: LicensePlan;
	canCustomizeBranding: boolean;
	canManageAccounts: boolean;
	/** Shared inboxes, mailbox sharing and booking hosts: Team only. */
	canShareMailboxes: boolean;
	/** Maximum enabled accounts; null is unlimited. */
	accountSeatLimit: number | null;
	canForwardEmail: boolean;
};
