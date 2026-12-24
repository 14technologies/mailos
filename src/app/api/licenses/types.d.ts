import type { LicensePlan, LicenseStatus, PlanUsage } from "@/lib/licenses/types";

export type LicenseKeyRequest = {
	licenseKey: string;
	plan?: Exclude<LicensePlan, "community">;
};

export type LicenseApiResponse = {
	license?: LicenseStatus;
	usage?: PlanUsage;
	error?: string;
};
