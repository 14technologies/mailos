import { templateFields } from "./merge";

/** A friendly note about the campaign message, shown while it is being written. */
export type CampaignTip =
	| { kind: "subjectLong" }
	| { kind: "shouting" }
	| { kind: "spammy"; phrase: string }
	| { kind: "personal"; column: string }
	| { kind: "links" };

/** Phrases that spam filters and readers both distrust. Checked case-insensitively, whole words. */
const SPAMMY = ["100% free", "act now", "buy now", "click here", "guaranteed", "risk free", "risk-free", "winner", "urgent", "limited time", "cash bonus", "no cost"];

/**
 * Plain checks on a campaign message, no AI: things that make mail land in spam or feel
 * impersonal. Returns at most one tip of each kind, most useful first.
 */
export function campaignMessageTips(subject: string, body: string, nameColumn: string | null): CampaignTip[] {
	const tips: CampaignTip[] = [];
	const trimmed = subject.trim();
	const fields = templateFields(`${subject}\n${body}`);
	if (nameColumn && !fields.length && body.trim()) tips.push({ kind: "personal", column: nameColumn });
	if (trimmed.length > 70) tips.push({ kind: "subjectLong" });
	const capsWords = trimmed.split(/\s+/).filter((word) => /^[A-Z]{4,}[!?.,]*$/.test(word));
	if (capsWords.length >= 2 || /!{2,}/.test(trimmed)) tips.push({ kind: "shouting" });
	const text = `${subject}\n${body}`.toLowerCase();
	const phrase = SPAMMY.find((candidate) => new RegExp(`(^|[^a-z0-9])${candidate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(text));
	if (phrase) tips.push({ kind: "spammy", phrase });
	if ((body.match(/https?:\/\/|www\./gi) ?? []).length > 3) tips.push({ kind: "links" });
	return tips;
}

/** A greeting line that uses the name column, with a fallback for empty cells: "Hi {{Name|there}},". */
export function greetingLine(column: string, hi = "Hi", there = "there"): string {
	const fallback = there.replace(/[{}|]/g, "").trim();
	return `${hi.trim()} {{${column}${fallback ? `|${fallback}` : ""}}},`;
}
