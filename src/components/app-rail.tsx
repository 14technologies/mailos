"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { HelpCircle, Settings, ShieldCheck } from "@/components/icons";
import type { LucideIcon } from "@/components/icons";
import { useCurrentUser } from "@/hooks/use-current-user";
import { USER_GUIDE_URL } from "@/lib/help";
import { getAppSection } from "./app-sections";
import { useBranding } from "./branding-provider";
import { useLanguage } from "./language-provider";
import { useApps } from "./use-apps";

function RailLink({ href, label, icon: Icon, active, unread, external }: { href: string; label: string; icon: LucideIcon; active?: boolean; unread?: number; external?: boolean }) {
	return (
		<Link
			href={href}
			{...(external ? { target: "_blank", rel: "noreferrer" } : {})}
			aria-current={active ? "page" : undefined}
			title={label}
			className={clsx("mailos-rail-link relative flex min-h-14 w-full flex-col items-center justify-center gap-1 px-1 py-1.5 text-[11px] font-medium leading-tight", active && "mailos-rail-active")}
		>
			<span className="relative">
				<Icon size={21} />
				{!!unread && <span className="mailos-rail-count absolute -end-2.5 -top-1.5 min-w-4 rounded-full px-1 text-center text-[10px] font-semibold leading-4">{unread > 99 ? "99+" : unread}</span>}
			</span>
			<span className="max-w-full truncate">{label}</span>
		</Link>
	);
}

/** The dark strip on the left of every signed-in screen from tablet width up: one place for MailOS's apps. */
export function AppRail() {
	const { t } = useLanguage();
	const branding = useBranding();
	const user = useCurrentUser();
	const section = getAppSection(usePathname() ?? "");
	const apps = useApps();
	return (
		<div className="mailos-rail z-40 hidden min-h-0 flex-col md:flex">
			<Link href="/inbox" aria-label={branding.appName} title={branding.appName} className="mailos-rail-brand flex h-16 shrink-0 items-center justify-center">
				{/* The installation's icon: the MailOS mark unless an admin uploaded their own. */}
				<img src="/api/branding/icon" alt="" width={32} height={32} className="h-8 w-8 rounded-lg" />
			</Link>
			<nav aria-label={t("navigation.apps")} className="flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-width:none]">
				{apps.map((app) => <RailLink key={app.id} {...app} />)}
				<span className="min-h-4 flex-1" />
				<RailLink href={USER_GUIDE_URL} label={t("navigation.help")} icon={HelpCircle} external />
				{user?.role === "admin" && <RailLink href="/admin" label={t("account.admin")} icon={ShieldCheck} active={section === "admin"} />}
				<RailLink href="/settings/account" label={t("settings.nav.settings")} icon={Settings} active={section === "settings"} />
			</nav>
		</div>
	);
}
