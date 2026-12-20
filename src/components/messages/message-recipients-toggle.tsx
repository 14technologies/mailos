"use client";

import { Fragment } from "react";
import { ChevronDown } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { cn } from "@/lib/utils";
import { recipientEntries } from "./recipient-summary";

/**
 * "to Fariha <fariha@example.org>": who a message went to, names in the text colour and each
 * address after it in small, lighter type. Null when the message lists nobody.
 */
export function RecipientsText({
	toAddr,
	ccAddr,
	bccAddr,
	ownAddresses,
	className,
}: {
	toAddr: string | null | undefined;
	ccAddr: string | null | undefined;
	/** Only known for mail the reader sent; listed with the other recipients. */
	bccAddr?: string | null;
	ownAddresses: string[];
	className?: string;
}) {
	const { t } = useLanguage();
	const { entries, more } = recipientEntries(toAddr, [ccAddr, bccAddr].filter(Boolean).join(", "), ownAddresses, t("message.recipient.me"));
	if (!entries.length) return null;
	// "to {recipients}" in the reader's language, with the list put where {recipients} goes.
	const marker = "\u0000";
	const [before, after = ""] = t("thread.to", { recipients: marker }).split(marker);
	return (
		<span className={cn("min-w-0 truncate", className)}>
			{before}
			{entries.map((entry, index) => (
				<Fragment key={`${entry.label}|${entry.address}`}>
					{index > 0 && ", "}
					<span className="text-neutral-700">{entry.label}</span>
					{entry.address && <span className="text-[11px] text-neutral-400"> &lt;{entry.address}&gt;</span>}
				</Fragment>
			))}
			{more > 0 && `, +${more}`}
			{after}
		</span>
	);
}

/** The "to …" line in an open message; it opens the message details, like Gmail. */
export function MessageRecipientsToggle({
	toAddr,
	ccAddr,
	bccAddr,
	ownAddresses,
	open,
	onToggle,
	className,
}: {
	toAddr: string | null | undefined;
	ccAddr: string | null | undefined;
	bccAddr?: string | null;
	ownAddresses: string[];
	open: boolean;
	onToggle: () => void;
	className?: string;
}) {
	const { t } = useLanguage();
	return (
		<button
			type="button"
			onClick={onToggle}
			aria-expanded={open}
			title={t("message.details")}
			className={cn("mailos-chat-meta -ml-1 inline-flex max-w-full items-center gap-0.5 rounded px-1 text-left text-[13px] text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800", className)}
		>
			<RecipientsText toAddr={toAddr} ccAddr={ccAddr} bccAddr={bccAddr} ownAddresses={ownAddresses} className="line-clamp-2 whitespace-normal [overflow-wrap:anywhere]" />
			<ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", open && "rotate-180")} aria-hidden="true" />
			<span className="sr-only">{t("message.details")}</span>
		</button>
	);
}
