"use client";

import { usePathname } from "next/navigation";
import { CalendarDays, HardDrive, Mail, Megaphone, Users } from "@/components/icons";
import type { LucideIcon } from "@/components/icons";
import { useSelectedMailbox } from "@/components/mailbox-provider";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useMessageCounts } from "@/hooks/use-message-counts";
import { getAppSection, type AppSection } from "./app-sections";
import { useLanguage } from "./language-provider";

export type AppLink = { id: AppSection; href: string; label: string; icon: LucideIcon; active: boolean; unread?: number };

/** MailOS's apps, in the same order on the desktop rail and the phone's tab bar. An app the administrator turned off is left out. */
export function useApps(): AppLink[] {
	const { t } = useLanguage();
	const user = useCurrentUser();
	const section = getAppSection(usePathname() ?? "");
	const { selectedMailbox, isLoading } = useSelectedMailbox();
	const { counts } = useMessageCounts(selectedMailbox?.id, !isLoading);
	return [
		{ id: "mail" as const, href: "/inbox", label: t("bottomNav.mail"), icon: Mail, unread: counts.folders.inbox?.unread ?? 0 },
		...(user?.calendarEnabled === false ? [] : [{ id: "calendar" as const, href: "/calendar", label: t("bottomNav.calendar"), icon: CalendarDays }]),
		{ id: "contacts" as const, href: "/contacts", label: t("navigation.contacts"), icon: Users },
		{ id: "campaigns" as const, href: "/campaigns", label: t("navigation.campaigns"), icon: Megaphone },
		...(user?.driveEnabled === false ? [] : [{ id: "drive" as const, href: "/drive", label: t("bottomNav.drive"), icon: HardDrive }]),
	].map((app) => ({ ...app, active: app.id === section }));
}
