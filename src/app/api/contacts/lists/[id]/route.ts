import { NextResponse } from "next/server";
import { deleteList, listLists, updateList } from "@/lib/contacts/book";
import { readJsonObject, withContactBook } from "@/lib/contacts/book-route";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
	const { id } = await params;
	return withContactBook(request, async ({ db, userId }) => {
		const body = await readJsonObject(request);
		await updateList(db, userId, id, { name: typeof body.name === "string" ? body.name : undefined });
		return NextResponse.json({ lists: await listLists(db, userId) });
	});
}

/** Deletes the list only; its contacts stay. */
export async function DELETE(request: Request, { params }: Params) {
	const { id } = await params;
	return withContactBook(request, async ({ db, userId }) => {
		await deleteList(db, userId, id);
		return NextResponse.json({ lists: await listLists(db, userId) });
	});
}
