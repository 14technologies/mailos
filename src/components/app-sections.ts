import { ADMIN_PAGES } from "@/lib/back-stack";

export type AppSection = "mail" | "calendar" | "contacts" | "campaigns" | "drive" | "settings" | "admin";

/** Which part of MailOS a screen belongs to: decides what the app rail and the phone's tab bar highlight. */
export function getAppSection(pathname: string): AppSection {
	const first = pathname.split("/")[1] ?? "";
	if (first === "calendar" || first === "booking") return "calendar";
	if (first === "contacts" || first === "campaigns" || first === "drive" || first === "settings" || first === "admin") return first;
	return ADMIN_PAGES.has(first) && !pathname.startsWith("/agent/") ? "admin" : "mail";
}

/** Contacts and Campaigns fill the page; Mail has its folders beside it. */
export function hasMailSidebar(pathname: string): boolean {
	return getAppSection(pathname) === "mail";
}
