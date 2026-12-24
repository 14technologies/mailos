import { defaultTranslator, type Translator } from "@/lib/i18n/utils";
import { Building2, Sparkles } from "@/components/icons";
import type { LicensePlan } from "./types";
import { authFetch } from "@/lib/auth/client";
import { formatUserDate } from "@/lib/time/utils";
import { LICENSE_STATUS_CHANGED_EVENT } from "@/lib/licenses/constants";
import { checkoutUrlFor, MAILOS_PLANS } from "@/lib/licenses/mailos-plans";
import type { LicenseAction, LicenseNotice, LicenseResponse, LicenseView } from "./types";

export const LICENSE_PLANS: LicensePlan[] = [
	{
		name: MAILOS_PLANS.pro.name,
		termsKey: "licenses.pro.terms",
		descriptionKey: "licenses.pro.description",
		featureKeys: ["licenses.pro.feature1", "licenses.pro.feature2", "licenses.pro.feature3", "licenses.pro.feature4", "licenses.keepVersion"],
		icon: Sparkles,
		checkouts: [
			{ labelKey: "licenses.getYearly", url: checkoutUrlFor("pro") },
			{ labelKey: "licenses.getLifetime", url: checkoutUrlFor("pro", "lifetime") },
		],
	},
	{
		name: MAILOS_PLANS.team.name,
		termsKey: "licenses.team.terms",
		descriptionKey: "licenses.team.description",
		featureKeys: ["licenses.team.feature1", "licenses.team.feature2", "licenses.team.feature3", "licenses.team.feature4", "licenses.keepVersion"],
		icon: Building2,
		checkouts: [{ labelKey: "licenses.getYearly", url: checkoutUrlFor("team") }],
	},
];

export async function loadLicense(): Promise<Required<Omit<LicenseResponse, "error">>> {
	const response = await authFetch("/api/licenses");
	const data = (await response.json()) as LicenseResponse;
	if (!response.ok || !data.license || !data.usage) throw new Error(data.error ?? defaultTranslator("licenses.loadFailed"));
	return { license: data.license, usage: data.usage };
}

export async function runLicenseAction(action: LicenseAction, licenseKey: string): Promise<LicenseView> {
	const response = await authFetch(`/api/licenses/${action}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ licenseKey }),
	});
	const data = (await response.json()) as LicenseResponse;
	if (!response.ok || !data.license) throw new Error(data.error ?? defaultTranslator("licenses.requestFailed"));
	window.dispatchEvent(new Event(LICENSE_STATUS_CHANGED_EVENT));
	return data.license;
}

export function formatLicensePlan(plan: string, t: Translator = defaultTranslator): string {
	return plan === "team" ? MAILOS_PLANS.team.name : plan === "pro" ? MAILOS_PLANS.pro.name : t("licenses.freePlan");
}

export function formatLicenseDate(value: Date | string | null): string {
	return value ? formatUserDate(value, { dateStyle: "medium" }) : "";
}

/** Whether this installation holds a Pro or Team license, also while it is paused. */
export function hasPaidLicense(license: LicenseView): boolean {
	return license.licensedPlan !== "community" && license.state !== "deactivated" && license.state !== "inactive";
}

/** The sentences about how long the plan runs and what the admin should do, most important first. */
export function licenseNotices(license: LicenseView, t: Translator, now = Date.now()): LicenseNotice[] {
	if (!hasPaidLicense(license)) return [];
	const plan = formatLicensePlan(license.licensedPlan, t);
	const date = formatLicenseDate(license.expiresAt);
	if (!license.active) {
		return [{ tone: "warning", text: license.state === "expired" && date ? t("licenses.ended", { plan, date }) : t("licenses.notValid", { plan }) }];
	}
	const notices: LicenseNotice[] = [];
	if (license.lifetime) notices.push({ tone: "ok", text: t("licenses.validForLife") });
	else if (license.expiresAt && license.pausesAt) {
		if (new Date(license.expiresAt).getTime() > now) notices.push({ tone: "ok", text: t("licenses.validUntil", { date }) });
		else if (new Date(license.pausesAt).getTime() > now) notices.push({ tone: "warning", text: t("licenses.grace", { date, pauseDate: formatLicenseDate(license.pausesAt) }) });
		else notices.push({ tone: "warning", text: t("licenses.unconfirmed", { date }) });
	}
	if (license.needsCheck) notices.push({ tone: "warning", text: t("licenses.checkOnce") });
	return notices;
}

/** The address a license is registered to, without the scheme. */
export function licenseSite(license: LicenseView): string {
	return (license.instanceUrl ?? "").replace(/^https?:\/\//, "");
}
