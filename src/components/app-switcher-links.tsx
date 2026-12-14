"use client";

import { CalendarDays, HardDrive, Inbox } from "@/components/icons";
import { useCurrentUser } from "@/hooks/use-current-user";
import { NavItem } from "./components-nav";
import { useLanguage } from "./language-provider";

type Section = "mail" | "calendar" | "drive";

/**
 * Links to MailOS's other apps (Mail, Calendar, Drive), shown in every section's side menu.
 * The section you are in is left out, and so is any app the administrator turned off.
 */
export function AppSwitcherLinks({ current, className }: { current: Section; className?: string }) {
	const { t } = useLanguage();
	const user = useCurrentUser();
	const apps = [
		{ id: "mail" as const, href: "/inbox", label: t("bottomNav.mail"), icon: Inbox, enabled: true },
		{ id: "calendar" as const, href: "/calendar", label: t("bottomNav.calendar"), icon: CalendarDays, enabled: user?.calendarEnabled !== false },
		{ id: "drive" as const, href: "/drive", label: t("bottomNav.drive"), icon: HardDrive, enabled: user?.driveEnabled !== false },
	].filter((app) => app.enabled && app.id !== current);
	if (apps.length === 0) return null;
	return (
		<nav aria-label={t("navigation.apps")} className={className}>
			{apps.map((app) => (
				<NavItem key={app.id} link={{ href: app.href, label: app.label, icon: app.icon }} />
			))}
		</nav>
	);
}
