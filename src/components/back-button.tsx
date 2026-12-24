"use client";

import clsx from "clsx";
import { usePathname } from "next/navigation";
import { ChevronLeft } from "@/components/icons";
import { goBackInApp, parentPath } from "@/lib/back-stack";
import { useLanguage } from "./language-provider";
import { isMessageReadingPath } from "./messages/reading-path";
import { useTwoColumnReading } from "./messages/use-two-column-reading";

/** Back to the previous screen. On every screen except the inbox, which is where back ends. */
export function BackButton({ className, showLabel }: { className?: string; showLabel?: boolean }) {
	const { t } = useLanguage();
	const pathname = usePathname() ?? "";
	const [twoColumnReading] = useTwoColumnReading();
	const reading = isMessageReadingPath(pathname);
	// The message reader has its own way back, except beside the list on wide screens.
	if (!parentPath(pathname) || (reading && !twoColumnReading)) return null;
	return (
		<button
			type="button"
			onClick={() => goBackInApp()}
			aria-label={t("navigation.back")}
			title={t("navigation.back")}
			className={clsx("h-11 shrink-0 items-center justify-center rounded-full text-blue-600 hover:bg-neutral-200 active:opacity-50", reading ? "hidden lg:flex" : "flex", showLabel ? "pl-1 pr-3 text-[15px]" : "w-10", className)}
		>
			<ChevronLeft size={26} className="shrink-0 rtl:rotate-180" />
			{showLabel && <span>{t("navigation.back")}</span>}
		</button>
	);
}
