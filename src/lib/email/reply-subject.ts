/** "Re:", "Fwd:", "AW:", "SV:", "RE[2]:" and the like, as mail apps in different languages write them. */
const PREFIX = /^\s*(?:re|fw|fwd|aw|wg|sv|vs|antw|tr|rv|enc|odp|ynt|res|ref|回复|答复|رد)\s*(?:\[\d+\])?\s*[:：]\s*/i;

/** A subject without its reply prefixes, in lower case and with single spaces. */
export function baseSubject(subject: string | null | undefined): string {
	let value = (subject ?? "").replace(/\s+/g, " ").trim();
	while (PREFIX.test(value)) value = value.replace(PREFIX, "");
	return value.trim().toLowerCase();
}

/**
 * Whether a received subject answers a sent one: the same words, or the sent ones after an automatic
 * reply's own prefix ("Automatic reply: Quote for the sign"). Short subjects must match exactly.
 */
export function answersSubject(received: string | null | undefined, sent: string | null | undefined): boolean {
	const original = baseSubject(sent);
	const answer = baseSubject(received);
	if (!original || !answer) return false;
	return answer === original || (original.length >= 8 && answer.endsWith(`: ${original}`));
}
