"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import clsx from "clsx";
import { useLanguage } from "@/components/language-provider";
import type { TranslationKey } from "@/lib/i18n/types";

const FOLDERS: { href: string; labelKey: TranslationKey }[] = [
	{ href: "/inbox", labelKey: "navigation.inbox" },
	{ href: "/starred", labelKey: "navigation.starred" },
	{ href: "/sent", labelKey: "navigation.sent" },
	{ href: "/drafts", labelKey: "navigation.drafts" },
	{ href: "/snoozed", labelKey: "navigation.snoozed" },
];

/** The folders people open most, one tap away above the mail list on phones. Any other folder shows first while it is open. */
export function MailFolderTabs({ title }: { title: string }) {
	const { t } = useLanguage();
	const pathname = usePathname() ?? "";
	const activeRef = useRef<HTMLAnchorElement>(null);
	const listed = FOLDERS.some((folder) => folder.href === pathname);
	const tabs = [...(listed ? [] : [{ href: pathname, label: title }]), ...FOLDERS.map((folder) => ({ href: folder.href, label: t(folder.labelKey) }))];

	useEffect(() => { activeRef.current?.scrollIntoView({ block: "nearest", inline: "center" }); }, [pathname]);

	return (
		<nav aria-label={t("navigation.folders")} className="flex min-w-0 flex-1 items-stretch self-stretch overflow-x-auto overscroll-x-contain [scrollbar-width:none]">
			{tabs.map((tab) => {
				const active = tab.href === pathname;
				return (
					<Link
						key={tab.href}
						ref={active ? activeRef : undefined}
						href={tab.href}
						aria-current={active ? "page" : undefined}
						className={clsx("relative flex shrink-0 items-center px-3 text-[15px]", active ? "mailos-folder-tab font-semibold text-neutral-950" : "text-neutral-500")}
					>
						<span className="max-w-[45vw] truncate">{tab.label}</span>
					</Link>
				);
			})}
		</nav>
	);
}
