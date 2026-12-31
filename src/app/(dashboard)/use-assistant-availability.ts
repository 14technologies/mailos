"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { AUTH_SESSION_CHANGED_EVENT, authFetch, getClientSessionToken } from "@/lib/auth/client";
import { readInitialAssistantAvailability, saveAssistantAvailability } from "@/lib/agent/availability-client";
import type { AssistantAvailabilityResponse } from "./assistant-availability-types";

export function useAssistantAvailability() {
	const [enabled, setEnabled] = useState<boolean | null>(null);
	useLayoutEffect(() => setEnabled(readInitialAssistantAvailability()), []);

	useEffect(() => {
		let active = true;
		let inFlight = false;
		let lastCheck = -Infinity;
		let generation = 0;
		const refresh = async (force = false) => {
			// Focus and visibilitychange are often emitted together. A short cooldown prevents
			// repeated reads on every tab switch; the API still authorizes every actual operation.
			if (inFlight || (!force && Date.now() - lastCheck < 60_000)) return;
			const token = getClientSessionToken();
			const current = generation;
			inFlight = true;
			lastCheck = Date.now();
			try {
				const response = await authFetch("/api/agent/availability", { redirectOnUnauthorized: false });
				if (!response.ok) return;
				const data = await response.json() as AssistantAvailabilityResponse;
				if (active && current === generation && token === getClientSessionToken()) {
					setEnabled(data.enabled);
					saveAssistantAvailability(data.enabled);
				}
			} catch { /* Availability can be refreshed when the window regains focus. */ }
			finally { if (current === generation) inFlight = false; }
		};
		const onFocus = () => { if (!document.hidden) void refresh(); };
		const onSessionChange = () => {
			generation++;
			inFlight = false;
			lastCheck = -Infinity;
			setEnabled(null);
			void refresh(true);
		};
		const onVisibilityChange = () => { if (!document.hidden) void refresh(); };
		void refresh();
		window.addEventListener("focus", onFocus);
		window.addEventListener(AUTH_SESSION_CHANGED_EVENT, onSessionChange);
		document.addEventListener("visibilitychange", onVisibilityChange);
		return () => {
			active = false;
			window.removeEventListener("focus", onFocus);
			window.removeEventListener(AUTH_SESSION_CHANGED_EVENT, onSessionChange);
			document.removeEventListener("visibilitychange", onVisibilityChange);
		};
	}, []);

	return enabled;
}
