"use client";

import { usePathname } from "next/navigation";
import { useCallback, useLayoutEffect, useRef, type ComponentPropsWithoutRef } from "react";
import { goBackInApp, isGoingBack, parentPath } from "@/lib/back-stack";
import { isMessageReadingPath } from "./messages/reading-path";
import { useEdgeSwipeBack } from "./messages/use-edge-swipe-back";
import { getScreenMotion } from "./screen-motion";

const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
// Kept outside the component: mail, settings, admin, calendar and Drive each mount their own.
let previousPath: string | null = null;

/**
 * The scrolling page area of every signed-in section. On phones it moves like an iPhone app: a
 * new screen slides in from the right, going back slides in from the left, and a swipe from the
 * left edge goes back.
 */
export function ScreenMain(props: ComponentPropsWithoutRef<"main">) {
	const ref = useRef<HTMLElement>(null);
	const pathname = usePathname() ?? "";

	useLayoutEffect(() => {
		const motion = getScreenMotion(previousPath, pathname, isGoingBack());
		previousPath = pathname;
		const element = ref.current;
		if (!motion || !element || typeof element.animate !== "function" || typeof window.matchMedia !== "function") return;
		if (!window.matchMedia("(max-width: 767px)").matches || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const start = motion === "push"
			? { transform: "translateX(100%)" }
			: { transform: "translateX(-30%)", opacity: 0.6 };
		element.animate([start, { transform: "none", opacity: 1 }], { duration: motion === "push" ? 340 : 320, easing: EASE });
	}, [pathname]);

	const goBack = useCallback(() => { goBackInApp(); }, []);
	// An open message handles its own swipe, so only the message moves.
	useEdgeSwipeBack(ref, goBack, !isMessageReadingPath(pathname) && parentPath(pathname) !== null, pathname);

	return <main {...props} ref={ref} id="main-content" tabIndex={-1} />;
}
