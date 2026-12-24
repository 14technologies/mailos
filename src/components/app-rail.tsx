"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { MouseEvent } from "react";
import clsx from "clsx";
import { HelpCircle, Settings, ShieldCheck } from "@/components/icons";
import type { LucideIcon } from "@/components/icons";
import { useCurrentUser } from "@/hooks/use-current-user";
import { USER_GUIDE_URL } from "@/lib/help";
import { getAppSection } from "./app-sections";
import { useBranding } from "./branding-provider";
import { useLanguage } from "./language-provider";
import { AppIcon, type SolidIconName } from "./app-icon";
import { useApps } from "./use-apps";
import { useTappedApp } from "./use-tapped-app";

function RailLink({ href, label, icon, solid, active, current = active, unread, external, onTap }: { href: string; label: string; icon: LucideIcon; solid?: SolidIconName; active?: boolean; current?: boolean; onTap?: (event: MouseEvent, href: string) => void; unread?: number; external?: boolean }) {
	return (
		<Link
			href={href}
			{...(external ? { target: "_blank", rel: "noreferrer" } : {})}
			onClick={(event) => onTap?.(event, href)}
			aria-current={current ? "page" : undefined}
			title={label}
			className={clsx("mailos-rail-link mx-2 flex min-h-14 shrink-0 flex-col items-center justify-center gap-1 rounded-xl px-0.5 py-1.5 text-[11px] font-medium leading-tight", active && "mailos-rail-active")}
		>
			<span className="relative">
				<AppIcon icon={icon} solid={solid} active={active} size={22} />
				{!!unread && <span className="mailos-badge absolute -end-2.5 -top-1.5">{unread > 99 ? "99+" : unread}</span>}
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
	const { tapped, onTap } = useTappedApp();
	const lit = (href: string, active: boolean) => (tapped ? tapped === href : active);
	return (
		<div className="mailos-rail z-40 hidden min-h-0 flex-col md:flex">
			<Link href="/inbox" aria-label={branding.appName} title={branding.appName} className="mailos-rail-brand flex h-16 shrink-0 items-center justify-center">
				{/* The installation's icon: the MailOS mark unless an admin uploaded their own. */}
				<img src="/api/branding/icon" alt="" width={32} height={32} className="h-8 w-8 rounded-lg" />
			</Link>
			<nav aria-label={t("navigation.apps")} className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pb-2 [scrollbar-width:none]">
				{apps.map((app) => <RailLink key={app.id} {...app} active={lit(app.href, app.active)} current={app.active} onTap={onTap} />)}
				<span className="min-h-4 flex-1" />
				<RailLink href={USER_GUIDE_URL} label={t("navigation.help")} icon={HelpCircle} external />
				{user?.role === "admin" && <RailLink href="/admin" label={t("account.admin")} icon={ShieldCheck} solid="admin" active={lit("/admin", section === "admin")} current={section === "admin"} onTap={onTap} />}
				<RailLink href="/settings/account" label={t("settings.nav.settings")} icon={Settings} solid="settings" active={lit("/settings/account", section === "settings")} current={section === "settings"} onTap={onTap} />
			</nav>
		</div>
	);
}
