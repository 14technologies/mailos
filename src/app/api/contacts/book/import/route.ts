import { NextResponse } from "next/server";
import { ContactBookError, importContacts } from "@/lib/contacts/book";
import { CONTACT_LIMITS, isValidContactEmail, normalizeContactEmail, uniqueNames, type ContactImportRow } from "@/lib/contacts/book-utils";
import { readJsonObject, withContactBook } from "@/lib/contacts/book-route";

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

function toImportRow(value: unknown): ContactImportRow | null {
	if (!value || typeof value !== "object") return null;
	const row = value as Record<string, unknown>;
	const email = normalizeContactEmail(typeof row.email === "string" ? row.email : "");
	if (!isValidContactEmail(email)) return null;
	const text = (field: string, max: number) => (typeof row[field] === "string" ? (row[field] as string).trim().slice(0, max) : "") || undefined;
	return {
		email,
		name: text("name", CONTACT_LIMITS.name),
		phone: text("phone", CONTACT_LIMITS.phone),
		company: text("company", CONTACT_LIMITS.company),
		notes: text("notes", CONTACT_LIMITS.note),
		labels: uniqueNames(strings(row.labels), CONTACT_LIMITS.tag).slice(0, CONTACT_LIMITS.tags),
	};
}

/** Saves one chunk of rows; the page parses the file and sends CONTACT_LIMITS.importRows at a time. */
export async function POST(request: Request) {
	return withContactBook(request, async ({ db, userId }) => {
		const body = await readJsonObject(request);
		if (!Array.isArray(body.rows) || body.rows.length > CONTACT_LIMITS.importRows) throw new ContactBookError(`Send up to ${CONTACT_LIMITS.importRows} rows at a time`, 400);
		const rows = body.rows.map(toImportRow).filter((row): row is ContactImportRow => !!row);
		const result = await importContacts(db, userId, rows, {
			labels: uniqueNames(strings(body.labels), CONTACT_LIMITS.tag).slice(0, CONTACT_LIMITS.tags),
			lists: uniqueNames(strings(body.lists), CONTACT_LIMITS.list).slice(0, CONTACT_LIMITS.lists),
		});
		return NextResponse.json({ ...result, skipped: body.rows.length - rows.length });
	});
}
