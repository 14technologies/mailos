import { NextResponse } from "next/server";
import { createTag, listTags } from "@/lib/contacts/book";
import { isContactTagStyle } from "@/lib/contacts/book-utils";
import { readJsonObject, withContactBook } from "@/lib/contacts/book-route";

export async function GET(request: Request) {
	return withContactBook(request, async ({ db, userId }) => NextResponse.json({ tags: await listTags(db, userId) }));
}

export async function POST(request: Request) {
	return withContactBook(request, async ({ db, userId }) => {
		const body = await readJsonObject(request);
		const id = await createTag(db, userId, typeof body.name === "string" ? body.name : "", isContactTagStyle(body.style) ? body.style : undefined);
		return NextResponse.json({ id, tags: await listTags(db, userId) }, { status: 201 });
	});
}
