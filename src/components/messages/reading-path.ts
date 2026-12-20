// Folders whose /<folder>/<messageId> page shows one open message.
const READING_ROOTS = new Set(["inbox", "sent", "archived", "spam", "trash", "starred", "snoozed", "scheduled", "all-inboxes"]);

/** True on an open-message page (/inbox/<id>, /folders/<folder>/<id>…), where phones show the reader full screen. */
export function isMessageReadingPath(pathname: string): boolean {
	const parts = pathname.split("/").filter(Boolean);
	if (parts[0] === "folders") return parts.length >= 3;
	return READING_ROOTS.has(parts[0] ?? "") && parts.length >= 2;
}
