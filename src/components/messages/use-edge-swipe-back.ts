"use client";

import { useEffect, type RefObject } from "react";

/** How far from the left edge a swipe may start, like iPhone's back gesture. */
export const EDGE = 28;
/** Release past this share of the width, or flicked fast enough, goes back. */
const DISTANCE_SHARE = 0.33;
const FLICK_SPEED = 0.5; // px per ms
const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";

/**
 * Phones: drag the open message from the left edge to go back to the list. The page follows the
 * finger, then either slides away (and `onBack` runs) or springs back.
 */
export function useEdgeSwipeBack(ref: RefObject<HTMLElement | null>, onBack: () => void, enabled: boolean, elementKey?: string) {
	useEffect(() => {
		const element = ref.current;
		// No matchMedia (very old browsers, test DOMs): no gesture, the back button still works.
		if (!enabled || !element || typeof window.matchMedia !== "function") return;
		const target = element;
		const phone = window.matchMedia("(max-width: 767px)");
		const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
		let startX = 0;
		let startY = 0;
		let startTime = 0;
		let tracking = false;
		let dragging = false;
		let lastX = 0;
		let lastTime = 0;
		let speed = 0;
		let settle = 0;

		function reset() {
			target.style.transition = "";
			target.style.transform = "";
			target.style.boxShadow = "";
			target.style.willChange = "";
		}

		function onStart(event: TouchEvent) {
			if (!phone.matches || event.touches.length !== 1) return;
			const touch = event.touches[0];
			if (touch.clientX > EDGE) return;
			tracking = true;
			dragging = false;
			startX = lastX = touch.clientX;
			startY = touch.clientY;
			startTime = lastTime = event.timeStamp;
			speed = 0;
		}

		function onMove(event: TouchEvent) {
			if (!tracking) return;
			const touch = event.touches[0];
			const dx = touch.clientX - startX;
			const dy = touch.clientY - startY;
			if (!dragging) {
				// A mostly vertical move is a scroll, not a back swipe.
				if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
					tracking = false;
					return;
				}
				if (dx < 8) return;
				dragging = true;
				target.style.transition = "none";
				target.style.willChange = "transform";
				target.style.boxShadow = "-12px 0 24px rgb(0 0 0 / 0.18)";
			}
			event.preventDefault();
			const elapsed = event.timeStamp - lastTime;
			if (elapsed > 0) speed = (touch.clientX - lastX) / elapsed;
			lastX = touch.clientX;
			lastTime = event.timeStamp;
			target.style.transform = `translateX(${Math.max(0, dx)}px)`;
		}

		function onEnd() {
			if (!tracking) return;
			tracking = false;
			if (!dragging) return;
			dragging = false;
			const width = target.clientWidth || window.innerWidth;
			const dx = lastX - startX;
			const goBack = dx > width * DISTANCE_SHARE || (speed > FLICK_SPEED && dx > 40) || (dx > 60 && lastTime - startTime < 180);
			const duration = reduceMotion.matches ? 0 : goBack ? 220 : 280;
			target.style.transition = `transform ${duration}ms ${EASE}`;
			target.style.transform = goBack ? `translateX(${width}px)` : "translateX(0)";
			window.setTimeout(() => {
				if (!goBack) return reset();
				onBack();
				// The next screen clears this. If the page stayed (it only changed its own state), show it again.
				settle = window.setTimeout(reset, 1200);
			}, duration);
		}

		target.addEventListener("touchstart", onStart, { passive: true });
		target.addEventListener("touchmove", onMove, { passive: false });
		target.addEventListener("touchend", onEnd);
		target.addEventListener("touchcancel", onEnd);
		return () => {
			target.removeEventListener("touchstart", onStart);
			target.removeEventListener("touchmove", onMove);
			target.removeEventListener("touchend", onEnd);
			target.removeEventListener("touchcancel", onEnd);
			window.clearTimeout(settle);
			reset();
		};
	}, [ref, onBack, enabled, elementKey]);
}
