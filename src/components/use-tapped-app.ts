import { useEffect, useState, type MouseEvent } from "react";
import { usePathname } from "next/navigation";

/** Lights up the app that was just tapped at once, instead of after its screen has loaded. */
export function useTappedApp(): { tapped: string | null; onTap: (event: MouseEvent, href: string) => void } {
	const pathname = usePathname();
	const [tapped, setTapped] = useState<string | null>(null);
	useEffect(() => { setTapped(null); }, [pathname]);
	useEffect(() => {
		if (!tapped) return;
		// The screen did not open (offline, or the person stayed): show the truth again.
		const timer = window.setTimeout(() => setTapped(null), 6000);
		return () => window.clearTimeout(timer);
	}, [tapped]);
	return {
		tapped,
		onTap: (event, href) => {
			if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
			setTapped(href === pathname ? null : href);
		},
	};
}
