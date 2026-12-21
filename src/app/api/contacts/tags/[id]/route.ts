import { NextResponse } from "next/server";
import { deleteTag, listTags, updateTag } from "@/lib/contacts/book";
import { isContactTagStyle } from "@/lib/contacts/book-utils";
import { readJsonObject, withContactBook } from "@/lib/contacts/book-route";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
	const { id } = await params;
	return withContactBook(request, async ({ db, userId }) => {
		const body = await readJsonObject(request);
		await updateTag(db, userId, id, {
			name: typeof body.name === "string" ? body.name : undefined,
			style: isContactTagStyle(body.style) ? body.style : undefined,
		});
		return NextResponse.json({ tags: await listTags(db, userId) });
	});
}

export async function DELETE(request: Request, { params }: Params) {
	const { id } = await params;
	return withContactBook(request, async ({ db, userId }) => {
		await deleteTag(db, userId, id);
		return NextResponse.json({ tags: await listTags(db, userId) });
	});
}
