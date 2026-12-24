import { isMessageReadingPath } from "./messages/reading-path";

/** The phone's bottom tabs and the folder tabs above the mail list. Switching between them is instant, like iPhone's tab bar. */
const TAB_ROOTS = new Set(["/inbox", "/starred", "/sent", "/drafts", "/snoozed", "/calendar", "/contacts", "/campaigns", "/drive"]);

export type ScreenMotion = "push" | "pop" | null;

/** How the next screen arrives on a phone: from the right when going deeper, from the left when going back. */
export function getScreenMotion(from: string | null, to: string, goingBack: boolean): ScreenMotion {
	if (!from || from === to) return null;
	// The message reader has its own slide in both directions.
	if (isMessageReadingPath(to) || (isMessageReadingPath(from) && goingBack)) return null;
	if (goingBack) return "pop";
	return TAB_ROOTS.has(to) ? null : "push";
}
