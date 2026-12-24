import type { TranslationKey } from "@/lib/i18n/types";
import type { LucideIcon } from "@/components/icons";
import type { LicenseStatus, PlanUsage } from "@/lib/licenses/types";

export type LicensePlan = {
	name: string;
	/** How the plan is sold; the prices themselves are only on 14technologies.com. */
	termsKey: TranslationKey;
	descriptionKey: TranslationKey;
	featureKeys: TranslationKey[];
	icon: LucideIcon;
	checkouts: { labelKey: TranslationKey; url: string }[];
};

export type LicenseAction = "activate" | "validate" | "deactivate";

/** A license as it arrives from the API, with its dates as text. */
export type LicenseView = Omit<LicenseStatus, "expiresAt" | "pausesAt" | "activatedAt" | "validatedAt"> & {
	expiresAt: string | null;
	pausesAt: string | null;
	activatedAt: string | null;
	validatedAt: string | null;
};

export type LicenseResponse = {
	license?: LicenseView;
	usage?: PlanUsage;
	error?: string;
};

export type LicenseNotice = { tone: "ok" | "warning"; text: string };
