import { NextResponse } from "next/server";
import { ContactBookError, deleteContacts, getContactView, saveContactForm } from "@/lib/contacts/book";
import { contactIdFromParam } from "@/lib/contacts/book-utils";
import { parseContactForm, readJsonObject, withContactBook } from "@/lib/contacts/book-route";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
	const id = contactIdFromParam((await params).id);
	return withContactBook(request, async ({ db, userId }) => {
		const contact = await getContactView(db, userId, id);
		if (!contact) throw new ContactBookError("Contact not found", 404);
		return NextResponse.json({ contact });
	});
}

/** Replaces the editable fields. The id in the response differs from the one sent when the email changed. */
export async function PUT(request: Request, { params }: Params) {
	const id = contactIdFromParam((await params).id);
	return withContactBook(request, async ({ db, userId }) => {
		const form = parseContactForm(await readJsonObject(request));
		if (!form.ok) throw new ContactBookError(form.error, 400);
		return NextResponse.json({ contact: await saveContactForm(db, userId, form.value, id) });
	});
}

export async function DELETE(request: Request, { params }: Params) {
	const id = contactIdFromParam((await params).id);
	return withContactBook(request, async ({ db, userId }) => {
		if (!(await deleteContacts(db, userId, [id]))) throw new ContactBookError("Contact not found", 404);
		return NextResponse.json({ ok: true });
	});
}
