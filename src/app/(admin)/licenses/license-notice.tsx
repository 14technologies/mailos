"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useLanguage } from "@/components/language-provider";
import type { LicenseView } from "./types";
import { licenseNotices, loadLicense } from "./utils";

/** On the admin overview: tells the primary admin when the license needs attention. Nothing while all is well. */
export function LicenseNotice() {
	const { t } = useLanguage();
	const [license, setLicense] = useState<LicenseView | null>(null);

	useEffect(() => {
		let active = true;
		void loadLicense().then((data) => { if (active) setLicense(data.license); }).catch(() => undefined);
		return () => { active = false; };
	}, []);

	const warning = license && licenseNotices(license, t).find((notice) => notice.tone === "warning");
	if (!warning) return null;
	return (
		<div role="status" className="mb-6 rounded-3xl bg-amber-50 p-5 text-sm leading-6 text-amber-800">
			<p>{warning.text}</p>
			<Link href="/licenses" className="mt-1 inline-flex min-h-11 items-center font-medium text-blue-700 hover:underline md:min-h-8">{t("licenses.open")}</Link>
		</div>
	);
}
