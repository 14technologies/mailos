"use client";

import { usePathname } from "next/navigation";
import { CalendarDays, HardDrive, Mail, Megaphone, Users } from "@/components/icons";
import type { LucideIcon } from "@/components/icons";
import { useSelectedMailbox } from "@/components/mailbox-provider";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useMessageCounts } from "@/hooks/use-message-counts";
import type { SolidIconName } from "./app-icon";
import { getAppSection, type AppSection } from "./app-sections";
import { useLanguage } from "./language-provider";

export type AppLink = { id: AppSection; href: string; label: string; icon: LucideIcon; solid: SolidIconName; active: boolean; unread?: number };

/** MailOS's apps, in the same order on the desktop rail and the phone's tab bar. An app the administrator turned off is left out. */
export function useApps(): AppLink[] {
	const { t } = useLanguage();
	const user = useCurrentUser();
	const section = getAppSection(usePathname() ?? "");
	const { selectedMailbox, isLoading } = useSelectedMailbox();
	const { counts } = useMessageCounts(selectedMailbox?.id, !isLoading);
	return [
		{ id: "mail" as const, href: "/inbox", label: t("bottomNav.mail"), icon: Mail, solid: "mail" as const, unread: counts.folders.inbox?.unread ?? 0 },
		...(user?.calendarEnabled === false ? [] : [{ id: "calendar" as const, href: "/calendar", label: t("bottomNav.calendar"), icon: CalendarDays, solid: "calendar" as const }]),
		{ id: "contacts" as const, href: "/contacts", label: t("navigation.contacts"), icon: Users, solid: "contacts" as const },
		{ id: "campaigns" as const, href: "/campaigns", label: t("navigation.campaigns"), icon: Megaphone, solid: "campaigns" as const },
		...(user?.driveEnabled === false ? [] : [{ id: "drive" as const, href: "/drive", label: t("bottomNav.drive"), icon: HardDrive, solid: "drive" as const }]),
	].map((app) => ({ ...app, active: app.id === section }));
}
