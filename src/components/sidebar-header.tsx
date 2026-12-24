"use client";

import Link from "next/link";
import { PanelLeft, X } from "@/components/icons";
import { useBranding } from "./branding-provider";
import { useSidebar } from "./sidebar-state";
import type { SidebarHeaderProps } from "./sidebar-state-types";
import { Tooltip } from "./ui/tooltip";
import { useLanguage } from "./language-provider";

/** The name over a section's side column, with the button that narrows it (or, on phones, closes the menu). */
export function SidebarHeader({ href, label }: SidebarHeaderProps) {
	const { t } = useLanguage();
	const branding = useBranding();
	const { minimal, mobile, toggle } = useSidebar();
	const toggleLabel = mobile ? t("navigation.close") : minimal ? t("navigation.expandMenu") : t("navigation.collapseMenu");
	const toggleButton = <button type="button" onClick={toggle} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-neutral-600 hover:bg-neutral-200 max-md:h-11 max-md:w-11" aria-label={toggleLabel}>
		{mobile ? <X size={22} /> : <PanelLeft size={20} className="rtl:-scale-x-100" />}
	</button>;
	return (
		<div className={`mb-3 flex h-10 items-center ${minimal ? "justify-center" : "justify-between gap-2 ps-1"}`}>
			{!minimal && <Link href={href} className="min-w-0 truncate rounded text-xl font-semibold tracking-tight text-neutral-900">{label ?? branding.appName}</Link>}
			{mobile ? toggleButton : <Tooltip label={toggleLabel} placement="right">{toggleButton}</Tooltip>}
		</div>
	);
}
