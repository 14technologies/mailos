"use client";

import { useState } from "react";
import { Star } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Tooltip } from "@/components/ui/tooltip";
import { toggleMessageStar } from "./message-list-row-actions-utils";

/** The star beside the subject of an open message, like Gmail. */
export function SubjectStarButton({ messageId, starred: initialStarred }: { messageId: string; starred: boolean }) {
	const { t } = useLanguage();
	const [starred, setStarred] = useState(initialStarred);
	const [pending, setPending] = useState(false);
	const label = starred ? t("message.removeStar") : t("message.star");

	async function onToggle() {
		setPending(true);
		setStarred((current) => !current);
		try {
			setStarred((await toggleMessageStar(messageId)).starred);
		} catch {
			setStarred((current) => !current);
		} finally {
			setPending(false);
		}
	}

	return (
		<Tooltip label={label}>
			<button
				type="button"
				onClick={() => void onToggle()}
				disabled={pending}
				aria-label={label}
				aria-pressed={starred}
				className="-mr-1 mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
			>
				<Star className={starred ? "h-5 w-5 fill-amber-400 text-amber-400 max-sm:h-6 max-sm:w-6" : "h-5 w-5 max-sm:h-6 max-sm:w-6"} />
			</button>
		</Tooltip>
	);
}
