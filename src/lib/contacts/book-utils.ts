/**
 * Pure helpers for the address book (Contacts page, CSV import/export and the website API in
 * /api/v1/contacts). No database or framework imports, so tests can load this file on its own.
 */
import { cleanEmail, isValidRecipientEmail } from "@/lib/campaigns/merge";

export type ContactTagStyle = "default" | "accent" | "muted";

/** Labels every address book offers; created on first use. */
export const BUILT_IN_TAGS: { name: string; style: ContactTagStyle }[] = [
	{ name: "MailOS customer", style: "accent" },
	{ name: "Cold lead", style: "muted" },
];

export const CONTACT_LIMITS = {
	email: 254,
	name: 200,
	phone: 50,
	company: 200,
	origin: 100,
	externalId: 200,
	note: 5000,
	notes: 20000,
	tag: 50,
	tags: 20,
	list: 100,
	lists: 20,
	/** Rows per import request: with one update each, it stays under D1's 50 queries a request on the free plan. */
	importRows: 30,
} as const;

/** A label or list name as stored: trimmed, inner spaces collapsed. */
export function cleanName(value: string, max: number): string {
	return value.replace(/\s+/g, " ").trim().slice(0, max);
}

/** Labels and lists are unique per account without regard to case. */
export function nameKey(value: string): string {
	return cleanName(value, 200).toLowerCase();
}

/** Unique, non-empty names in their first spelling. */
export function uniqueNames(values: string[], max: number): string[] {
	const seen = new Map<string, string>();
	for (const value of values) {
		const name = cleanName(value, max);
		if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
	}
	return [...seen.values()];
}

/**
 * The chip style a new label starts with. The built-ins keep theirs; other names ending in "customer"
 * (such as "DineOS customer") are filled like "MailOS customer", and ones ending in "lead" are muted.
 */
export function defaultTagStyle(name: string): ContactTagStyle {
	const key = nameKey(name);
	const builtIn = BUILT_IN_TAGS.find((tag) => tag.name.toLowerCase() === key);
	if (builtIn) return builtIn.style;
	if (/\bcustomers?$/.test(key)) return "accent";
	if (/\bleads?$/.test(key)) return "muted";
	return "default";
}

export function isContactTagStyle(value: unknown): value is ContactTagStyle {
	return value === "default" || value === "accent" || value === "muted";
}

export function normalizeContactEmail(value: string): string {
	return cleanEmail(value);
}

export function isValidContactEmail(value: string): boolean {
	return isValidRecipientEmail(value);
}

/** The website API's request body after validation. Absent or empty fields are undefined and leave stored values alone. */
export type ContactUpsertInput = {
	email: string;
	name?: string;
	phone?: string;
	company?: string;
	tags: string[];
	lists: string[];
	removeTags: string[];
	removeLists: string[];
	origin?: string;
	note?: string;
	externalId?: string;
};

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

function optionalString(body: Record<string, unknown>, field: string, max: number): ParseResult<string | undefined> {
	const value = body[field];
	if (value === undefined || value === null) return { ok: true, value: undefined };
	if (typeof value !== "string") return { ok: false, error: `${field} must be a string` };
	const trimmed = value.trim();
	if (trimmed.length > max) return { ok: false, error: `${field} must be at most ${max} characters` };
	return { ok: true, value: trimmed || undefined };
}

function stringList(body: Record<string, unknown>, field: string, maxItems: number, maxLength: number): ParseResult<string[]> {
	const value = body[field];
	if (value === undefined || value === null) return { ok: true, value: [] };
	if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return { ok: false, error: `${field} must be an array of strings` };
	if (value.length > maxItems) return { ok: false, error: `${field} can have at most ${maxItems} items` };
	if (value.some((item: string) => item.trim().length > maxLength)) return { ok: false, error: `each of ${field} must be at most ${maxLength} characters` };
	return { ok: true, value: uniqueNames(value as string[], maxLength) };
}

/** Validates `POST /api/v1/contacts/upsert`. Unknown fields are ignored. */
export function parseContactUpsert(body: unknown): ParseResult<ContactUpsertInput> {
	if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Send a JSON object" };
	const record = body as Record<string, unknown>;
	if (typeof record.email !== "string" || !record.email.trim()) return { ok: false, error: "email is required" };
	const email = normalizeContactEmail(record.email);
	if (!isValidContactEmail(email)) return { ok: false, error: "email is not a valid address" };

	const fields = {
		name: optionalString(record, "name", CONTACT_LIMITS.name),
		phone: optionalString(record, "phone", CONTACT_LIMITS.phone),
		company: optionalString(record, "company", CONTACT_LIMITS.company),
		source: optionalString(record, "source", CONTACT_LIMITS.origin),
		note: optionalString(record, "note", CONTACT_LIMITS.note),
		external_id: optionalString(record, "external_id", CONTACT_LIMITS.externalId),
	};
	for (const result of Object.values(fields)) if (!result.ok) return result;
	const tags = stringList(record, "tags", CONTACT_LIMITS.tags, CONTACT_LIMITS.tag);
	if (!tags.ok) return tags;
	const lists = stringList(record, "lists", CONTACT_LIMITS.lists, CONTACT_LIMITS.list);
	if (!lists.ok) return lists;
	const removeTags = stringList(record, "remove_tags", CONTACT_LIMITS.tags, CONTACT_LIMITS.tag);
	if (!removeTags.ok) return removeTags;
	const removeLists = stringList(record, "remove_lists", CONTACT_LIMITS.lists, CONTACT_LIMITS.list);
	if (!removeLists.ok) return removeLists;

	const value = (result: ParseResult<string | undefined>) => (result.ok ? result.value : undefined);
	return {
		ok: true,
		value: {
			email,
			name: value(fields.name),
			phone: value(fields.phone),
			company: value(fields.company),
			origin: value(fields.source),
			note: value(fields.note),
			externalId: value(fields.external_id),
			tags: tags.value,
			lists: lists.value,
			removeTags: removeTags.value,
			removeLists: removeLists.value,
		},
	};
}

/** Whether `text` is already one whole note, not merely part of one ("Order 12" is not in "Order 123"). */
function hasNote(notes: string, text: string): boolean {
	for (let at = notes.indexOf(text); at >= 0; at = notes.indexOf(text, at + 1)) {
		const startsNote = /(^|\n\n)(\d{4}-\d{2}-\d{2}: )?$/.test(notes.slice(0, at));
		const endsNote = /^\s*($|\n\n)/.test(notes.slice(at + text.length));
		if (startsNote && endsNote) return true;
	}
	return false;
}

/**
 * Adds a dated note below the existing notes. A note that is already there is not added again, so a
 * retried request leaves the notes as they were. The oldest text is dropped past the size limit.
 */
export function appendNote(existing: string | null | undefined, note: string | undefined, at: Date): string | null {
	const current = existing ?? "";
	const text = note?.replace(/\r\n/g, "\n").trim();
	if (!text || hasNote(current, text)) return existing ?? null;
	const entry = `${at.toISOString().slice(0, 10)}: ${text}`;
	const next = current.trim() ? `${current.trimEnd()}\n\n${entry}` : entry;
	return next.length > CONTACT_LIMITS.notes ? next.slice(next.length - CONTACT_LIMITS.notes) : next;
}

/** Spreadsheet columns the import recognises, by header name. */
export type ContactImportColumns = {
	email: string;
	name: string | null;
	firstName: string | null;
	lastName: string | null;
	phone: string | null;
	company: string | null;
	labels: string | null;
	notes: string | null;
};

const IMPORT_HEADERS: Record<Exclude<keyof ContactImportColumns, "email">, RegExp> = {
	name: /^(name|full[\s_-]?name|contact([\s_-]?name)?|display[\s_-]?name)$/i,
	firstName: /^(first[\s_-]?name|given[\s_-]?name|first)$/i,
	lastName: /^(last[\s_-]?name|surname|family[\s_-]?name|last)$/i,
	phone: /^(phone|phone[\s_-]?number|mobile|mobile[\s_-]?number|telephone|tel|whats[\s_-]?app)$/i,
	company: /^(company|organi[sz]ation|business|company[\s_-]?name|org)$/i,
	labels: /^(labels?|tags?)$/i,
	notes: /^(notes?|comments?)$/i,
};

/** Picks columns by header; the email column is the one whose values are mostly addresses. */
export function guessImportColumns(columns: string[], rows: Record<string, string>[]): ContactImportColumns {
	const sample = rows.slice(0, 200);
	let email = columns[0] ?? "";
	let best = -1;
	for (const column of columns) {
		const valid = sample.filter((row) => isValidContactEmail(normalizeContactEmail(row[column] ?? ""))).length;
		const score = valid * 2 + (/^(e-?mail|email address|e-?mail id)$/i.test(column.trim()) ? 1 : 0);
		if (score > best) { email = column; best = score; }
	}
	const pick = (test: RegExp) => columns.find((column) => column !== email && test.test(column.trim())) ?? null;
	return {
		email,
		name: pick(IMPORT_HEADERS.name),
		firstName: pick(IMPORT_HEADERS.firstName),
		lastName: pick(IMPORT_HEADERS.lastName),
		phone: pick(IMPORT_HEADERS.phone),
		company: pick(IMPORT_HEADERS.company),
		labels: pick(IMPORT_HEADERS.labels),
		notes: pick(IMPORT_HEADERS.notes),
	};
}

export type ContactImportRow = { email: string; name?: string; phone?: string; company?: string; labels: string[]; notes?: string };

/** One spreadsheet row as a contact, or null when it has no valid address. */
export function importRowToContact(row: Record<string, string>, columns: ContactImportColumns): ContactImportRow | null {
	const cell = (column: string | null, max: number) => (column ? cleanName((row[column] ?? "").replace(/^'(?=[=+\-@])/, ""), max) : "") || undefined;
	const email = normalizeContactEmail(row[columns.email] ?? "");
	if (!isValidContactEmail(email)) return null;
	const joined = [cell(columns.firstName, CONTACT_LIMITS.name), cell(columns.lastName, CONTACT_LIMITS.name)].filter(Boolean).join(" ");
	const labels = columns.labels ? uniqueNames((row[columns.labels] ?? "").split(/[;,|]/), CONTACT_LIMITS.tag).slice(0, CONTACT_LIMITS.tags) : [];
	const notes = columns.notes ? (row[columns.notes] ?? "").trim().slice(0, CONTACT_LIMITS.note) || undefined : undefined;
	return {
		email,
		name: cell(columns.name, CONTACT_LIMITS.name) ?? (joined || undefined),
		phone: cell(columns.phone, CONTACT_LIMITS.phone),
		company: cell(columns.company, CONTACT_LIMITS.company),
		labels,
		notes,
	};
}

export type ContactExportRecord = {
	email: string;
	name: string | null;
	phone: string | null;
	company: string | null;
	labels: string[];
	lists: string[];
	origin: string | null;
	notes: string | null;
	createdAt: string;
	updatedAt: string | null;
};

export const EXPORT_HEADER = ["Email", "Name", "Phone", "Company", "Labels", "Lists", "Source", "Notes", "Created", "Updated"];

/**
 * Names and notes can come from a website form, and Excel runs a cell starting with "=" as a formula.
 * An apostrophe makes it text; the import takes it off again. Phone numbers such as +44 20 stay as they are.
 */
function safeCell(value: string): string {
	return /^[=@\t\r]/.test(value) || (/^[+-]/.test(value) && !/^[+-][\d\s().-]*$/.test(value)) ? `'${value}` : value;
}

/** Rows for the CSV export; labels and lists are joined with "; " so the file imports back. */
export function contactExportGrid(records: ContactExportRecord[]): string[][] {
	return [
		EXPORT_HEADER,
		...records.map((record) => [
			record.email,
			record.name ?? "",
			record.phone ?? "",
			record.company ?? "",
			record.labels.join("; "),
			record.lists.join("; "),
			record.origin ?? "",
			record.notes ?? "",
			record.createdAt.slice(0, 10),
			record.updatedAt ? record.updatedAt.slice(0, 10) : "",
		].map(safeCell)),
	];
}

/** Columns a campaign gets from a contact list, so {{First name}} and {{Company}} work as with a spreadsheet. */
export const CAMPAIGN_LIST_COLUMNS = ["Email", "Name", "First name", "Company", "Phone"];

export function contactCampaignRow(contact: { email: string; name: string | null; company: string | null; phone: string | null }): Record<string, string> {
	const name = contact.name?.trim() ?? "";
	return {
		Email: contact.email,
		Name: name,
		"First name": name.split(/\s+/)[0] ?? "",
		Company: contact.company ?? "",
		Phone: contact.phone ?? "",
	};
}

/** A contact id from a route parameter. Ids always contain ":", so one without it is still URL-encoded. */
export function contactIdFromParam(value: string): string {
	return value.includes(":") ? value : decodeURIComponent(value);
}
