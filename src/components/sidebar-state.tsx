"use client";

import { noteVisit, setBackNavigator, useBackHandler } from "@/lib/back-stack";
import { createContext, useContext, useEffect, useLayoutEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { fetchCurrentUser } from "@/hooks/use-current-user";
import { readColumnWidth, readInitialColumnWidth, saveColumnWidth } from "./column-width-preferences";
import { isMobileViewport, useIsMobile, useIsTablet } from "./sidebar-mobile-utils";
import { readInitialSidebarMinimal, saveInitialSidebarMinimal, syncInitialSidebarWidth } from "./sidebar-state-utils";
import type { SidebarProviderProps, SidebarState } from "./sidebar-state-types";

const SidebarContext = createContext<SidebarState>({ minimal: false, width: 260, userId: null, toggle: () => undefined, setWidth: () => undefined, setForcedMinimal: () => undefined, mobile: false, mobileOpen: false });

export function SidebarProvider({ children, expandedWidth = 260, mobileOverlay = false }: SidebarProviderProps) {
	const [minimal, setMinimal] = useState(false);
	const [forcedMinimal, setForcedMinimal] = useState(false);
	const [width, setWidth] = useState(expandedWidth);
	const [widthReady, setWidthReady] = useState(false);
	const [userId, setUserId] = useState<string | null>(null);
	const [storageKey, setStorageKey] = useState<string | null>(null);
	const pathname = usePathname();
	const mobile = useIsMobile();
	const [mobileOpen, setMobileOpen] = useState(false);
	// On a tablet the menu starts as icons; opening it there does not change the choice saved for wider windows.
	const tablet = useIsTablet();
	const [tabletOpen, setTabletOpen] = useState(false);
	const narrow = forcedMinimal || (tablet ? !tabletOpen : minimal);
	// Overlay layouts have no minified rail on phones: the menu is either fully shown over the page or hidden.
	const overlay = mobileOverlay && mobile;

	const router = useRouter();
	useEffect(() => {
		setMobileOpen(false);
	}, [pathname, mobile]);
	// The phone's back button walks MailOS's own screens (see back-stack).
	useEffect(() => { if (pathname) noteVisit(pathname); }, [pathname]);
	useEffect(() => {
		setBackNavigator((path) => router.replace(path));
		return () => setBackNavigator(null);
	}, [router]);
	useBackHandler(mobileOpen, () => setMobileOpen(false));

	// Collapse on first load and after every navigation on phones, so the overlay never sticks open.
	useEffect(() => {
		if (mobile) setMinimal(true);
	}, [pathname, mobile]);

	useEffect(() => {
		if (!mobile) setMinimal(readInitialSidebarMinimal());
	}, [mobile]);

	useLayoutEffect(() => {
		setMinimal(readInitialSidebarMinimal());
		setWidth(readInitialColumnWidth("sidebar", expandedWidth, 200, 480));
		const frame = requestAnimationFrame(() => setWidthReady(true));
		return () => cancelAnimationFrame(frame);
	}, [expandedWidth]);

	useLayoutEffect(() => {
		syncInitialSidebarWidth(width, narrow);
	}, [width, narrow]);

	useEffect(() => {
		// The sidebar preference is cosmetic, so every failure here degrades to the default.
		void fetchCurrentUser()
			.then((user) => {
				const userId = user?.id;
					if (!userId) return;
					setUserId(userId);
					const key = `mailos-sidebar-minimal:${userId}`;
				setStorageKey(key);
		if (isMobileViewport()) return;
				try {
						const storedMinimal = localStorage.getItem(key);
						const savedMinimal = storedMinimal === null ? readInitialSidebarMinimal() : storedMinimal === "true";
						setMinimal(savedMinimal);
						saveInitialSidebarMinimal(savedMinimal);
						localStorage.setItem(key, String(savedMinimal));
						const savedWidth = readColumnWidth(userId, "sidebar", readInitialColumnWidth("sidebar", expandedWidth, 200, 480), 200, 480);
						setWidth(savedWidth);
						saveColumnWidth(userId, "sidebar", savedWidth);
				} catch {
					// Storage can be unavailable in private windows; keep the default.
				}
			})
			.catch(() => undefined);
	}, []);

	function toggle() {
		if (overlay) {
			setMobileOpen((current) => !current);
			return;
		}
		if (tablet) {
			setForcedMinimal(false);
			setTabletOpen(narrow);
			return;
		}
		if (forcedMinimal) {
			setForcedMinimal(false);
			setMinimal(false);
			if (!isMobileViewport()) {
				saveInitialSidebarMinimal(false);
				if (storageKey) localStorage.setItem(storageKey, "false");
			}
			return;
		}
		setMinimal((current) => {
			const next = !current;
			if (!isMobileViewport()) {
				saveInitialSidebarMinimal(next);
				if (storageKey) localStorage.setItem(storageKey, String(next));
			}
			return next;
		});
	}

	return (
		<SidebarContext.Provider value={{ minimal: !overlay && narrow, width, userId, toggle, setWidth, setForcedMinimal, mobile: overlay, mobileOpen }}>
			<div className="h-full" style={{ "--sidebar-width": widthReady ? `${narrow ? 72 : width}px` : `var(--persisted-sidebar-width, ${expandedWidth}px)`, "--sidebar-transition-duration": widthReady ? "200ms" : "0ms" } as React.CSSProperties}>
				{children}
			</div>
		</SidebarContext.Provider>
	);
}

export function useSidebar() {
	return useContext(SidebarContext);
}
