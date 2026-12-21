import { NextResponse } from "next/server";
import { createList, listLists } from "@/lib/contacts/book";
import { readJsonObject, withContactBook } from "@/lib/contacts/book-route";

export async function GET(request: Request) {
	return withContactBook(request, async ({ db, userId }) => NextResponse.json({ lists: await listLists(db, userId) }));
}

export async function POST(request: Request) {
	return withContactBook(request, async ({ db, userId }) => {
		const body = await readJsonObject(request);
		const id = await createList(db, userId, typeof body.name === "string" ? body.name : "");
		return NextResponse.json({ id, lists: await listLists(db, userId) }, { status: 201 });
	});
}
