import { getEmailDisplayName, normalizeEmailAddress, splitEmailAddressList } from "@/lib/email/address";
import { formatRecipientAddress } from "@/lib/email/recipient-display";

/**
 * Short "to" line for a message header, as Gmail shows it: "me, careers".
 * The reader's own addresses read as `meLabel`; others by display name or the part before the @,
 * or as "Name <address>" when the person chose to see full recipient addresses.
 */
export function summarizeRecipients(
	toAddr: string | null | undefined,
	ccAddr: string | null | undefined,
	ownAddresses: string[],
	meLabel: string,
	limit = 3,
	fullAddresses = false,
): string {
	const own = new Set(ownAddresses.map(normalizeEmailAddress));
	const seen = new Set<string>();
	const names: string[] = [];
	for (const entry of [...splitEmailAddressList(toAddr), ...splitEmailAddressList(ccAddr)]) {
		const address = normalizeEmailAddress(entry);
		if (!address || seen.has(address)) continue;
		seen.add(address);
		names.push(own.has(address) ? meLabel : fullAddresses ? formatRecipientAddress(entry, "full") : getEmailDisplayName(entry));
	}
	// "me" first, like Gmail.
	names.sort((a, b) => Number(b === meLabel) - Number(a === meLabel));
	if (names.length <= limit) return names.join(", ");
	return `${names.slice(0, limit).join(", ")}, +${names.length - limit}`;
}
