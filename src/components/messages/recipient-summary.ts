import { getEmailAddress, normalizeEmailAddress, parseEmailAddressParts, splitEmailAddressList } from "@/lib/email/address";

/** One person on a message's "to" line: the name to show and, in small type after it, the address. */
export type RecipientEntry = {
	/** Display name, `meLabel` for the reader's own addresses, or the address when there is no name. */
	label: string;
	/** Shown after the label; empty when the label already is the address. */
	address: string;
	me: boolean;
};

/**
 * The people a message went to (To and Cc, then Bcc when given), without repeats,
 * the reader's own addresses first as "me", like Gmail. At most `limit`; `more` counts the rest.
 */
export function recipientEntries(
	toAddr: string | null | undefined,
	ccAddr: string | null | undefined,
	ownAddresses: string[],
	meLabel: string,
	limit = 3,
): { entries: RecipientEntry[]; more: number } {
	const own = new Set(ownAddresses.map(normalizeEmailAddress));
	const seen = new Set<string>();
	const all: RecipientEntry[] = [];
	for (const entry of [...splitEmailAddressList(toAddr), ...splitEmailAddressList(ccAddr)]) {
		const key = normalizeEmailAddress(entry);
		if (!key || seen.has(key)) continue;
		seen.add(key);
		const address = getEmailAddress(entry).trim() || entry.trim();
		const me = own.has(key);
		const name = parseEmailAddressParts(entry).name?.trim();
		all.push(me ? { label: meLabel, address, me } : name && name.toLowerCase() !== address.toLowerCase() ? { label: name, address, me } : { label: address, address: "", me });
	}
	all.sort((a, b) => Number(b.me) - Number(a.me));
	return { entries: all.slice(0, limit), more: Math.max(0, all.length - limit) };
}

/** The same line as plain text: "me <support@x.com>, Fariha <fariha@y.org>, +2". */
export function summarizeRecipients(
	toAddr: string | null | undefined,
	ccAddr: string | null | undefined,
	ownAddresses: string[],
	meLabel: string,
	limit = 3,
): string {
	const { entries, more } = recipientEntries(toAddr, ccAddr, ownAddresses, meLabel, limit);
	const parts = entries.map((entry) => (entry.address ? `${entry.label} <${entry.address}>` : entry.label));
	if (more) parts.push(`+${more}`);
	return parts.join(", ");
}
