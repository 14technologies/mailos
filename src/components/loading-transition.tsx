"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { PageLoadingContext } from "@/components/page-loading";
import { RouteLoadingBar } from "@/components/route-loading-bar";
import type { LoadingTransitionProps } from "./loading-transition-types";

/**
 * No full-screen loading screen: like Gmail on a phone, the app frame appears as soon as the
 * session is confirmed, and pages fill in behind their own skeleton rows. A thin bar at the top
 * shows while the session check or any page load that asked to be visible is still running.
 */
export function LoadingTransition({ children, ready }: LoadingTransitionProps) {
	const [visibleLoads, setVisibleLoads] = useState(0);
	const visibleIds = useRef(new Set<string>());

	const reportLoading = useCallback((id: string, loading: boolean, silent = false) => {
		if (loading && !silent) visibleIds.current.add(id);
		else visibleIds.current.delete(id);
		setVisibleLoads(visibleIds.current.size);
	}, []);
	const loadingContext = useMemo(() => ({ reportLoading }), [reportLoading]);

	return (
		<PageLoadingContext.Provider value={loadingContext}>
			<div className="relative min-h-dvh bg-[#f6f8fc]">
				{(!ready || visibleLoads > 0) && <RouteLoadingBar />}
				{ready && children}
			</div>
		</PageLoadingContext.Provider>
	);
}
