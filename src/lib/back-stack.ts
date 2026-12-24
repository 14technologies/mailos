"use client";

import { useEffect, useRef } from "react";

/**
 * The phone's back button closes whatever is open on top (a menu, a dialog, the composer, the
 * slide-out menu) before it leaves the page, like a native mail app. Things that open register a
 * handler here; the Android app calls `window.__mailosBack()` first and only navigates back or
 * offers to exit when it returns false.
 */
type BackHandler = () => void;
const handlers: BackHandler[] = [];

export function pushBackHandler(handler: BackHandler): () => void {
	handlers.push(handler);
	return () => {
		const index = handlers.lastIndexOf(handler);
		if (index >= 0) handlers.splice(index, 1);
	};
}

export function handleBack(): boolean {
	// Menus, dialogs and sheets (Radix) close on Escape, and sit above everything else.
	const overlay = document.querySelector('[role="menu"][data-state="open"], [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="listbox"][data-state="open"]');
	if (overlay) {
		(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
		return true;
	}
	const top = handlers[handlers.length - 1];
	if (top) {
		top();
		return true;
	}
	return goBackInApp();
}

/*
 * The screens visited in this app session. The phone's own back button can skip history entries
 * that a page added without a tap (Chrome's history-manipulation rule), which made back leave the
 * app from an open email. MailOS therefore walks its own screens: back returns to the previous
 * screen, and with none (opened from a notification) it goes up: from an email to its folder and
 * from any other screen to the inbox.
 */
const visited: string[] = [];
let poppedByBrowser = false;
let replaceNext = false;
let navigateUp: ((path: string) => void) | null = null;

const MAIL_FOLDERS = new Set(["inbox", "all-inboxes", "archived", "drafts", "scheduled", "sent", "snoozed", "spam", "starred", "trash"]);
export const ADMIN_PAGES = new Set(["mailboxes", "domains", "routing", "webhooks", "spam-filter", "connections", "api-keys", "general", "agent", "accounts", "activity", "audit-logs", "backups", "branding", "licenses", "ai-usage"]);
const LISTS_WITH_DETAILS = new Set(["campaigns", "contacts", "mailboxes", "accounts"]);
const NO_PARENT = ["/login", "/setup", "/reset-password", "/offline", "/oauth"];

export function parentPath(path: string): string | null {
	if (path === "/" || NO_PARENT.some((prefix) => path === prefix || path.startsWith(prefix + "/"))) return null;
	const parts = path.split("/").filter(Boolean);
	if (parts.length === 0) return null;
	if (MAIL_FOLDERS.has(parts[0]) && parts.length >= 2) return "/" + parts[0];
	if (parts[0] === "folders" && parts.length >= 3) return `/folders/${parts[1]}`;
	if (parts[0] === "inbox") return null;
	// Admin pages go up to the admin overview; a detail page anywhere goes up to its own list.
	if (ADMIN_PAGES.has(parts[0]) && parts.length === 1) return "/admin";
	if (LISTS_WITH_DETAILS.has(parts[0]) && parts.length >= 2) return "/" + parts.slice(0, parts[0] === "accounts" && parts.length > 2 ? 2 : 1).join("/");
	// Settings open from their list on phones, as in iPhone Settings.
	if (parts[0] === "settings" && parts.length >= 2) return parts.length >= 3 ? `/settings/${parts[1]}` : "/settings";
	return "/inbox";
}

/** Called on every screen change by the app shell. */
export function noteVisit(path: string) {
	// The old section can report itself once more while the next one loads; going back is still on.
	if (visited[visited.length - 1] === path) return;
	if (poppedByBrowser) {
		poppedByBrowser = false;
		const index = visited.lastIndexOf(path);
		if (index >= 0) {
			visited.length = index + 1;
			return;
		}
	}
	if (replaceNext && visited.length) visited[visited.length - 1] = path;
	else visited.push(path);
	replaceNext = false;
	if (visited.length > 100) visited.splice(0, visited.length - 100);
}

/**
 * Leaves the current screen for `path` the way Back would: when `path` is the screen before this
 * one, step back in history (so the phone's Back doesn't reopen what was just closed); otherwise
 * open `path` in place of the current entry.
 */
export function returnTo(path: string, navigate: (path: string) => void, replace: (path: string) => void = navigate) {
	const current = window.location.pathname;
	if (visited.length >= 2 && visited[visited.length - 1] === current && visited[visited.length - 2] === path) {
		poppedByBrowser = true;
		window.history.back();
		return;
	}
	replaceNext = true;
	replace(path);
}

export function setBackNavigator(navigate: ((path: string) => void) | null) {
	navigateUp = navigate;
}

/** True while the screen being opened is reached by going back, so it slides in from the left. */
export function isGoingBack(): boolean {
	return poppedByBrowser || replaceNext;
}

/** What a Back button on the page does: the previous screen, or one level up when there is none. */
export function goBackInApp(): boolean {
	const current = window.location.pathname;
	if (visited.length >= 2 && visited[visited.length - 1] === current) {
		poppedByBrowser = true;
		window.history.back();
		return true;
	}
	let up = parentPath(current);
	// Wider screens show the list of settings beside the page, so the list has no page of its own there.
	if (up === "/settings" && typeof window.matchMedia === "function" && window.matchMedia("(min-width: 768px)").matches) up = "/inbox";
	if (up && navigateUp) {
		replaceNext = true;
		navigateUp(up);
		return true;
	}
	return false;
}

if (typeof window !== "undefined") {
	(window as Window & { __mailosBack?: () => boolean }).__mailosBack = handleBack;
	// Tells the Android app that a false answer means "nothing left to go back to": offer to exit.
	(window as Window & { __mailosInAppBack?: boolean }).__mailosInAppBack = true;
	// Only a change of screen counts: a page may keep its own steps (a Drive folder) in the query.
	window.addEventListener("popstate", () => { poppedByBrowser = visited[visited.length - 1] !== window.location.pathname; });
}

/** While `active`, the back button runs `handler` (e.g. closes this panel) instead of going back. */
export function useBackHandler(active: boolean, handler: () => void) {
	const latest = useRef(handler);
	latest.current = handler;
	useEffect(() => {
		if (!active) return;
		return pushBackHandler(() => latest.current());
	}, [active]);
}
