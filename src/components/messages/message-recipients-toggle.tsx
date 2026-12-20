"use client";

import { ChevronDown } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { cn } from "@/lib/utils";
import { summarizeRecipients } from "./recipient-summary";

/** "to me, careers ⌄": the short recipient line that opens the message details, like Gmail. */
export function MessageRecipientsToggle({
	toAddr,
	ccAddr,
	ownAddresses,
	open,
	onToggle,
	fullAddresses = false,
	className,
}: {
	toAddr: string | null | undefined;
	ccAddr: string | null | undefined;
	ownAddresses: string[];
	open: boolean;
	onToggle: () => void;
	/** The "show full recipient addresses" setting. */
	fullAddresses?: boolean;
	className?: string;
}) {
	const { t } = useLanguage();
	const recipients = summarizeRecipients(toAddr, ccAddr, ownAddresses, t("message.recipient.me"), 3, fullAddresses);
	return (
		<button
			type="button"
			onClick={onToggle}
			aria-expanded={open}
			title={t("message.details")}
			className={cn("mailos-chat-meta -ml-1 inline-flex max-w-full items-center gap-0.5 rounded px-1 text-left text-[13px] text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800", className)}
		>
			<span className="truncate">{recipients ? t("thread.to", { recipients }) : t("message.details")}</span>
			<ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", open && "rotate-180")} aria-hidden="true" />
			<span className="sr-only">{t("message.details")}</span>
		</button>
	);
}
