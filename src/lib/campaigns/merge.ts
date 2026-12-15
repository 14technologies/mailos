/**
 * Mail merge: fills {{Column name}} placeholders from a spreadsheet row and turns the plain-text body into
 * simple HTML. Shared by the browser (preview) and the server (sending), so both show the same result.
 */

export type MergeRow = Record<string, string>;

const PLACEHOLDER = /\{\{\s*([^{}|]+?)\s*(?:\|\s*([^{}]*?)\s*)?\}\}/g;

/** Column names compare without case, spaces, dashes or underscores: {{First name}} matches "first_name". */
export function fieldKey(name: string): string {
	return name.toLowerCase().replace(/[\s_\-.]+/g, "");
}

export function rowLookup(row: MergeRow): Map<string, string> {
	const lookup = new Map<string, string>();
	for (const [name, value] of Object.entries(row)) {
		const key = fieldKey(name);
		if (!lookup.has(key) || (!lookup.get(key) && value)) lookup.set(key, value ?? "");
	}
	return lookup;
}

/** Placeholder names used in a template, as written. */
export function templateFields(template: string): string[] {
	return [...new Set([...template.matchAll(PLACEHOLDER)].map((match) => match[1].trim()))];
}

/** Names a template uses that the spreadsheet has no column for (and that give no fallback). */
export function missingFields(template: string, columns: string[]): string[] {
	const known = new Set(columns.map(fieldKey));
	known.add("unsubscribeurl");
	return [...template.matchAll(PLACEHOLDER)]
		.filter((match) => match[2] === undefined && !known.has(fieldKey(match[1])))
		.map((match) => match[1].trim())
		.filter((name, index, all) => all.indexOf(name) === index);
}

/** Fills placeholders; an empty or unknown field uses its fallback ({{First name|there}}) or becomes empty. */
export function renderTemplate(template: string, row: MergeRow, extra: Record<string, string> = {}): string {
	const lookup = rowLookup({ ...row, ...extra });
	return template.replace(PLACEHOLDER, (_match, name: string, fallback: string | undefined) => {
		const value = lookup.get(fieldKey(name))?.trim();
		return value ? value : (fallback ?? "");
	});
}

function escapeHtml(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;

/** Plain text to HTML: paragraphs, line breaks and clickable links. Nothing the sender typed is treated as HTML. */
export function textToHtml(text: string): string {
	const paragraphs = text.replace(/\r\n?/g, "\n").trim().split(/\n{2,}/);
	return paragraphs
		.map((paragraph) => {
			const escaped = escapeHtml(paragraph).replace(URL_PATTERN, (url) => `<a href="${url}">${url}</a>`);
			return `<p style="margin:0 0 1em">${escaped.replace(/\n/g, "<br>")}</p>`;
		})
		.join("\n");
}

export type RenderedMessage = { subject: string; text: string; html: string };

/**
 * The message for one recipient. When the body has no {{unsubscribe_url}} placeholder and an unsubscribe
 * link is wanted, a short footer is added to both parts.
 */
export function renderMessage(
	subjectTemplate: string,
	bodyTemplate: string,
	row: MergeRow,
	options: { unsubscribeUrl?: string | null; footer?: string } = {},
): RenderedMessage {
	const extra: Record<string, string> = options.unsubscribeUrl ? { unsubscribe_url: options.unsubscribeUrl } : {};
	const subject = renderTemplate(subjectTemplate, row, extra).replace(/[\r\n]+/g, " ").trim();
	let text = renderTemplate(bodyTemplate, row, extra).trim();
	const placed = templateFields(bodyTemplate).some((name) => fieldKey(name) === "unsubscribeurl");
	if (options.unsubscribeUrl && !placed) {
		text += `\n\n--\n${options.footer ?? "Don't want these emails?"} ${options.unsubscribeUrl}`;
	}
	return { subject, text, html: textToHtml(text) };
}

const EMAIL = /^[^\s@<>(),;:"\[\]]+@[^\s@<>(),;:"\[\]]+\.[^\s@<>(),;:"\[\]]{2,}$/;

export function isValidRecipientEmail(value: string): boolean {
	return value.length <= 254 && EMAIL.test(value);
}

/** Pulls a bare address out of "Name <address>" or a cell with stray spaces or a mailto: prefix. */
export function cleanEmail(value: string): string {
	const trimmed = (value ?? "").trim().replace(/^mailto:/i, "");
	const angle = /<([^<>]+)>/.exec(trimmed);
	return (angle ? angle[1] : trimmed).trim().toLowerCase();
}
