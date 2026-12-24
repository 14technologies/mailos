"use client";

import Link from "next/link";
import { useLanguage } from "@/components/language-provider";
import { useCurrentUser } from "@/hooks/use-current-user";
import { cn } from "@/lib/utils";
import type { PlanLimitMessageProps } from "./plan-limit-message-types";

/** An error under a form. When the plan is the reason, the primary admin also gets a link to the plans. */
export function PlanLimitMessage({ message, planLimit, className }: PlanLimitMessageProps) {
	const { t } = useLanguage();
	const user = useCurrentUser();
	return (
		<div role="alert" className={cn("text-sm text-red-700", className)}>
			<p>{message}</p>
			{planLimit && user?.isPrimaryAdmin && (
				<Link href="/licenses" className="inline-flex min-h-11 items-center font-medium text-blue-700 hover:underline md:min-h-8">
					{t("licenses.seePlans")}
				</Link>
			)}
		</div>
	);
}
