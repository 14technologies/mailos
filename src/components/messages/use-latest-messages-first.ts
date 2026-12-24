import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "mailos-latest-messages-first";
const CHANGE_EVENT = "mailos:latest-messages-first-changed";

function readStored(): boolean {
	try {
		return localStorage.getItem(STORAGE_KEY) === "on";
	} catch {
		return false;
	}
}

/**
 * Whether conversations display newest to oldest. Off by default, like Gmail: the email that was
 * answered stands above its answer.
 */
export function useLatestMessagesFirst(): [boolean, (next: boolean) => void] {
	const [enabled, setEnabled] = useState(false);

	useEffect(() => {
		const sync = () => setEnabled(readStored());
		sync();
		window.addEventListener(CHANGE_EVENT, sync);
		window.addEventListener("storage", sync);
		return () => {
			window.removeEventListener(CHANGE_EVENT, sync);
			window.removeEventListener("storage", sync);
		};
	}, []);

	const update = useCallback((next: boolean) => {
		try {
			localStorage.setItem(STORAGE_KEY, next ? "on" : "off");
		} catch {
			// Private mode or blocked storage: the toggle still applies for this page.
		}
		setEnabled(next);
		window.dispatchEvent(new Event(CHANGE_EVENT));
	}, []);

	return [enabled, update];
}
