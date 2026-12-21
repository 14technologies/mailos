import { NextResponse } from "next/server";
import { ContactBookError, contactListCampaignRows } from "@/lib/contacts/book";
import { CAMPAIGN_LIST_COLUMNS } from "@/lib/contacts/book-utils";
import { withContactBook } from "@/lib/contacts/book-route";

type Params = { params: Promise<{ id: string }> };

/** The list in the shape a campaign reads from a spreadsheet. */
export async function GET(request: Request, { params }: Params) {
	const { id } = await params;
	return withContactBook(request, async ({ db, userId }) => {
		const result = await contactListCampaignRows(db, userId, id);
		if (!result) throw new ContactBookError("List not found", 404);
		return NextResponse.json({ name: result.list.name, columns: CAMPAIGN_LIST_COLUMNS, rows: result.rows });
	});
}
