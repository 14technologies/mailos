"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { RefreshCw } from "@/components/icons";

const THRESHOLD = 72;
const MAX_PULL = 110;

/**
 * Gmail-style swipe down to refresh on touch screens. Pull the list down from the top of
 * the list (`scrollRef`); past the threshold a release asks the list to reload. The spinner stays
 * until `refreshing` turns false. No effect with a mouse or when the list is scrolled.
 */
export function PullToRefresh({ scrollRef, refreshing, label }: { scrollRef: RefObject<HTMLElement | null>; refreshing: boolean; label: string }) {
	const [pull, setPull] = useState(0);
	const [waiting, setWaiting] = useState(false);
	const start = useRef<{ y: number; x: number } | null>(null);
	const pullRef = useRef(0);

	useEffect(() => {
		const main = scrollRef.current;
		if (!main) return;
		const set = (value: number) => {
			pullRef.current = value;
			setPull(value);
		};
		const onStart = (event: TouchEvent) => {
			if (main.scrollTop > 0 || event.touches.length !== 1) return;
			start.current = { y: event.touches[0].clientY, x: event.touches[0].clientX };
		};
		const onMove = (event: TouchEvent) => {
			const origin = start.current;
			if (!origin) return;
			const dy = event.touches[0].clientY - origin.y;
			const dx = Math.abs(event.touches[0].clientX - origin.x);
			// Horizontal swipes belong to the row actions; upward moves are ordinary scrolling.
			if (dy <= 0 || dx > dy || main.scrollTop > 0) {
				start.current = null;
				set(0);
				return;
			}
			if (event.cancelable) event.preventDefault();
			set(Math.min(MAX_PULL, dy * 0.5));
		};
		const onEnd = () => {
			if (!start.current) return;
			start.current = null;
			if (pullRef.current >= THRESHOLD) {
				setWaiting(true);
				window.dispatchEvent(new CustomEvent("mailos:messages-changed", { detail: { kind: "refresh" } }));
			}
			set(0);
		};
		main.addEventListener("touchstart", onStart, { passive: true });
		main.addEventListener("touchmove", onMove, { passive: false });
		main.addEventListener("touchend", onEnd);
		main.addEventListener("touchcancel", onEnd);
		return () => {
			main.removeEventListener("touchstart", onStart);
			main.removeEventListener("touchmove", onMove);
			main.removeEventListener("touchend", onEnd);
			main.removeEventListener("touchcancel", onEnd);
		};
	}, [scrollRef]);

	// The list reports loading a moment after the request starts; stop once it settles.
	const sawLoading = useRef(false);
	useEffect(() => {
		if (!waiting) return;
		if (refreshing) sawLoading.current = true;
		else if (sawLoading.current) {
			sawLoading.current = false;
			setWaiting(false);
		}
		const timeout = window.setTimeout(() => setWaiting(false), 8000);
		return () => window.clearTimeout(timeout);
	}, [refreshing, waiting]);

	const visible = pull > 0 || waiting;
	if (!visible) return null;
	const offset = waiting ? THRESHOLD * 0.75 : pull * 0.75;
	const armed = pull >= THRESHOLD;
	return (
		<div aria-hidden={!waiting} className="pointer-events-none sticky top-0 z-20 h-0 md:hidden">
			<div
				role={waiting ? "status" : undefined}
				aria-label={waiting ? label : undefined}
				className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-white text-blue-700 shadow-[0_1px_3px_rgb(0_0_0/0.3)]"
				style={{ transform: `translateY(${offset - 32}px)`, opacity: waiting || armed ? 1 : Math.max(0.35, pull / THRESHOLD) }}
			>
				<RefreshCw
					className={waiting ? "h-5 w-5 animate-spin motion-reduce:animate-none" : "h-5 w-5"}
					style={waiting ? undefined : { transform: `rotate(${pull * 3}deg)` }}
				/>
			</div>
		</div>
	);
}
