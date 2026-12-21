import { NextResponse } from "next/server";
import { ContactBookError, listContacts, saveContactForm } from "@/lib/contacts/book";
import { contactQueryFromUrl, parseContactForm, readJsonObject, withContactBook } from "@/lib/contacts/book-route";

export async function GET(request: Request) {
	return withContactBook(request, async ({ db, userId }) => NextResponse.json(await listContacts(db, userId, contactQueryFromUrl(request))));
}

export async function POST(request: Request) {
	return withContactBook(request, async ({ db, userId }) => {
		const form = parseContactForm(await readJsonObject(request));
		if (!form.ok) throw new ContactBookError(form.error, 400);
		return NextResponse.json({ contact: await saveContactForm(db, userId, form.value) }, { status: 201 });
	});
}
