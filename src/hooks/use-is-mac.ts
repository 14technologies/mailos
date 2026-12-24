"use client";

import { useCallback, useEffect, useState } from "react";

/** Apple keyboards have ⌘ where others have Ctrl. False on the server and for the first render. */
export function useIsMac(): boolean {
	const [mac, setMac] = useState(false);
	useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.platform)), []);
	return mac;
}

/** Texts name shortcuts the Mac way, for example "Bold (⌘B)"; elsewhere this gives "Bold (Ctrl+B)". */
export function useShortcutText(): (text: string) => string {
	const mac = useIsMac();
	return useCallback((text) => mac ? text : text.replace(/⌘\s?\+?\s?/g, "Ctrl+"), [mac]);
}
