"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronLeft, Columns2 } from "@/components/icons";
import clsx from "clsx";
import { returnTo } from "@/lib/back-stack";
import { useLanguage } from "@/components/language-provider";
import { Tooltip } from "@/components/ui/tooltip";
import { useMessageListVisibility } from "./message-list-visibility";
import type { MessageReadingHeaderButtonProps } from "./message-reading-header-button-types";

export function MessageReadingHeaderButton({ assistantVisible }: MessageReadingHeaderButtonProps) {
	const { t } = useLanguage();
	const router = useRouter();
	const { visible, toggle, singleColumn, backHref, backLabel } = useMessageListVisibility();
	const label = singleColumn
		? t("message.nav.backTo", { folder: backLabel })
		: assistantVisible ? null : visible ? t("message.nav.hideList") : t("message.nav.showList");

	function handleClick() {
		if (singleColumn) router.push(backHref);
		else toggle();
	}

	const backToList = t("message.nav.backTo", { folder: backLabel });
	return (<>
		{/* Phones read one message full screen, so they always get a way back: "‹ Inbox", like iPhone apps. */}
		{!singleColumn && (
			<button
				type="button"
				className="relative z-10 -ml-1 flex min-w-0 max-w-[45%] shrink items-center rounded-full py-2 pl-0.5 pr-2 text-[17px] text-blue-600 active:opacity-50 lg:hidden"
				onClick={() => returnTo(backHref, (path) => router.push(path), (path) => router.replace(path))}
				aria-label={backToList}
			>
				<ChevronLeft size={28} className="shrink-0 rtl:rotate-180" />
				<span className="-ml-0.5 truncate">{backLabel}</span>
			</button>
		)}
		<Tooltip label={label} className={singleColumn ? "inline-flex" : "hidden lg:inline-flex"}>
			<button
				type="button"
				className={clsx(!singleColumn && assistantVisible ? "opacity-40" : !singleColumn && !visible ? "opacity-60 hover:opacity-100" : "", (singleColumn || !assistantVisible) && "hover:bg-neutral-100 hover:text-neutral-900", "relative z-10 shrink-0 rounded-full p-2 text-neutral-600 duration-200")}
				onClick={handleClick}
				disabled={!singleColumn && assistantVisible}
				aria-label={label ?? t("message.nav.listUnavailable")}
				aria-pressed={singleColumn ? undefined : visible}
			>
				{singleColumn ? <ArrowLeft size={18} className="rtl:rotate-180" /> : <Columns2 size={18} />}
			</button>
		</Tooltip>
	</>);
}
