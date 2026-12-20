/**
 * Which composer mode a draft was written in. Drafts store only HTML, so an HTML-mode draft would
 * otherwise reopen in the normal editor; this remembers the choice on this device, per draft.
 */
export type DraftBodyMode = "normal" | "html";

const key = (draftId: string) => `mailos:draft-body-mode:${draftId}`;

export function readDraftBodyMode(draftId: string): DraftBodyMode {
	try {
		return window.localStorage.getItem(key(draftId)) === "html" ? "html" : "normal";
	} catch {
		return "normal";
	}
}

export function saveDraftBodyMode(draftId: string, mode: DraftBodyMode) {
	try {
		if (mode === "html") window.localStorage.setItem(key(draftId), "html");
		else window.localStorage.removeItem(key(draftId));
	} catch {
		/* Private mode or full storage: the draft just reopens in the normal editor. */
	}
}
