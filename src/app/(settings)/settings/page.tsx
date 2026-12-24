"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { SettingsList } from "@/components/settings/settings-nav";

/** Phones get the list of settings; wider screens show it beside every page, so they go to the first one. */
export default function SettingsPage() {
	const router = useRouter();
	useEffect(() => {
		if (window.matchMedia("(min-width: 768px)").matches) router.replace("/settings/account");
	}, [router]);
	return <div className="md:hidden"><SettingsList /></div>;
}
