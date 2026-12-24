"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, HelpCircle, ShieldCheck } from "@/components/icons";
import { NavItem } from "@/components/components-nav";
import { useLanguage } from "@/components/language-provider";
import { SidebarFooter } from "@/components/sidebar-footer";
import { SidebarHeader } from "@/components/sidebar-header";
import { SidebarScaffold } from "@/components/sidebar-scaffold";
import { useSidebar } from "@/components/sidebar-state";
import { useCurrentUser } from "@/hooks/use-current-user";
import { USER_GUIDE_URL } from "@/lib/help";
import { cn } from "@/lib/utils";
import { isActiveSettingsPath, settingsNavSections } from "./settings-nav-utils";

function useSettingsSections() {
	const canManageMailboxes = useCurrentUser()?.canManageMailboxes === true;
	return settingsNavSections.map((section) => ({
		...section,
		items: section.items.filter((item) => !item.requiresMailboxAccess || canManageMailboxes),
	}));
}

/** The side column of Settings, from tablet width up. */
export function SettingsNav() {
	const { t } = useLanguage();
	const { minimal } = useSidebar();
	const sections = useSettingsSections();
	return (
		<SidebarScaffold header={<SidebarHeader href="/settings/account" label={t("settings.nav.settings")} />} footer={<SidebarFooter />}>
			{sections.map((section, index) => (
				<div key={section.labelKey} className={cn("space-y-px", index > 0 && "mt-5")}>
					{index > 0 && !minimal && <h2 className="px-4 pb-1.5 text-[13px] font-medium text-neutral-500">{t(section.labelKey)}</h2>}
					{section.items.map((item) => <NavItem key={item.href} link={{ href: item.href, label: t(item.labelKey), icon: item.icon }} />)}
				</div>
			))}
		</SidebarScaffold>
	);
}

/** Settings on phones: a list that opens each page, as in iPhone Settings. */
export function SettingsList() {
	const { t } = useLanguage();
	const pathname = usePathname() ?? "";
	const isAdmin = useCurrentUser()?.role === "admin";
	const row = "flex min-h-14 items-center gap-4 px-1 text-base text-neutral-900 active:bg-neutral-100";
	return (
		<div className="space-y-8">
			<h1 className="text-2xl font-semibold tracking-tight text-neutral-900">{t("settings.nav.settings")}</h1>
			{useSettingsSections().map((section, index) => (
				<section key={section.labelKey} aria-label={t(section.labelKey)}>
					{index > 0 && <h2 className="px-1 pb-2 text-sm font-medium text-neutral-500">{t(section.labelKey)}</h2>}
					<div className="divide-y divide-neutral-200 border-y border-neutral-200">
						{section.items.map(({ href, labelKey, icon: Icon }) => (
							<Link key={href} href={href} aria-current={isActiveSettingsPath(pathname, href) ? "page" : undefined} className={row}>
								<Icon size={21} className="text-neutral-600" /><span className="flex-1">{t(labelKey)}</span><ChevronRight size={18} className="text-neutral-400 rtl:-scale-x-100" />
							</Link>
						))}
					</div>
				</section>
			))}
			<div className="divide-y divide-neutral-200 border-y border-neutral-200">
				{isAdmin && <Link href="/admin" className={row}><ShieldCheck size={21} className="text-neutral-600" /><span className="flex-1">{t("account.admin")}</span><ChevronRight size={18} className="text-neutral-400 rtl:-scale-x-100" /></Link>}
				<a href={USER_GUIDE_URL} target="_blank" rel="noreferrer" className={row}><HelpCircle size={21} className="text-neutral-600" /><span className="flex-1">{t("navigation.help")}</span></a>
			</div>
		</div>
	);
}
