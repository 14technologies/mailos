"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import type { LicenseStatus } from "@/lib/licenses/types";
import { loadLicenseIndicatorStatus } from "./license-indicator-utils";
import { LICENSE_STATUS_CHANGED_EVENT } from "@/lib/licenses/constants";
import { useCurrentUser } from "@/hooks/use-current-user";

export function LicenseIndicator() {
	const { t } = useLanguage();
	const [license, setLicense] = useState<LicenseStatus | null>(null);
	// Only the primary admin may read or change the licence; asking for anyone else is a 403.
	const isPrimaryAdmin = useCurrentUser()?.isPrimaryAdmin === true;

	useEffect(() => {
		if (!isPrimaryAdmin) return;
		let cancelled = false;

		function load() {
			void loadLicenseIndicatorStatus().then((nextLicense) => {
				if (!cancelled) setLicense(nextLicense);
			});
		}

		load();
		window.addEventListener(LICENSE_STATUS_CHANGED_EVENT, load);
		return () => {
			cancelled = true;
			window.removeEventListener(LICENSE_STATUS_CHANGED_EVENT, load);
		};
	}, [isPrimaryAdmin]);

	if (!isPrimaryAdmin || !license || license.active) return null;

	return (
		<Link
				href="/licenses"
				className="hidden rounded-full bg-blue-100 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-blue-900 hover:bg-blue-200 md:inline-flex"
			>
				{t("license.upgrade")}
			</Link>
	);
}
