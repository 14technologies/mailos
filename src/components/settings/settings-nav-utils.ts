import { Download, Inbox, KeyRound, Mail, Route, ShieldCheck, Smartphone, Upload, UserRound } from "@/components/icons";
import type { SettingsNavSection } from "./settings-nav-types";

export const settingsNavSections: SettingsNavSection[] = [
	{
		labelKey: "settings.nav.settings",
		items: [
			{
				href: "/settings/account",
				icon: UserRound,
				labelKey: "settings.nav.account",
			},
			{
				href: "/settings/inbox",
				icon: Inbox,
				labelKey: "settings.nav.inbox",
			},
			{
				href: "/settings/security",
				icon: ShieldCheck,
				labelKey: "settings.nav.security",
			},
			{
				href: "/settings/api-keys",
				icon: KeyRound,
				labelKey: "settings.nav.apiKeys",
			},
			{
				href: "/settings/app-passwords",
				icon: Smartphone,
				labelKey: "settings.nav.appPasswords",
			},
			{
				href: "/settings/rules",
				icon: Route,
				labelKey: "settings.nav.rules",
			},
		],
	},
	{
		labelKey: "settings.nav.mailbox",
		items: [
			{
				href: "/settings/mailboxes",
				icon: Mail,
				labelKey: "admin.nav.mailboxes",
				requiresMailboxAccess: true,
			},
			{
				href: "/settings/import",
				icon: Download,
				labelKey: "settings.nav.import",
			},
			{
				href: "/settings/export",
				icon: Upload,
				labelKey: "settings.nav.export",
			},
		],
	},
];

export function isActiveSettingsPath(pathname: string, href: string): boolean {
	return pathname === href || pathname.startsWith(`${href}/`);
}
