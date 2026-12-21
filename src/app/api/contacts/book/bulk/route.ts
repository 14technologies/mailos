import { NextResponse } from "next/server";
import { changeContacts, ContactBookError, deleteContacts } from "@/lib/contacts/book";
import { idList, readJsonObject, withContactBook } from "@/lib/contacts/book-route";

/** Deletes, labels or lists the selected contacts. */
export async function POST(request: Request) {
	return withContactBook(request, async ({ db, userId }) => {
		const body = await readJsonObject(request);
		const ids = idList(body.ids, 200);
		if (!ids.length) throw new ContactBookError("Choose at least one contact", 400);
		const changed = body.delete === true
			? await deleteContacts(db, userId, ids)
			: await changeContacts(db, userId, ids, {
				addTagIds: idList(body.addTagIds, 80),
				removeTagIds: idList(body.removeTagIds, 80),
				addListIds: idList(body.addListIds, 80),
				removeListIds: idList(body.removeListIds, 80),
			});
		return NextResponse.json({ changed });
	});
}
