import { gridToCsv } from "@/lib/campaigns/spreadsheet";
import { exportContacts } from "@/lib/contacts/book";
import { contactExportGrid } from "@/lib/contacts/book-utils";
import { contactQueryFromUrl, withContactBook } from "@/lib/contacts/book-route";

/** The contacts matching the current filters as a CSV file that opens in Excel and imports back. */
export async function GET(request: Request) {
	return withContactBook(request, async ({ db, userId }) => new Response(gridToCsv(contactExportGrid(await exportContacts(db, userId, contactQueryFromUrl(request)))), {
		headers: {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": `attachment; filename="mailos-contacts-${new Date().toISOString().slice(0, 10)}.csv"`,
			"Cache-Control": "no-store",
		},
	}));
}
