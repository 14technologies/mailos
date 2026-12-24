import { gridToCsv, gridToXlsx } from "@/lib/campaigns/spreadsheet";
import { exportContacts } from "@/lib/contacts/book";
import { contactExportGrid } from "@/lib/contacts/book-utils";
import { contactQueryFromUrl, withContactBook } from "@/lib/contacts/book-route";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The contacts matching the current filters as a file that imports back: Excel with `format=xlsx`, otherwise CSV. */
export async function GET(request: Request) {
	const xlsx = new URL(request.url).searchParams.get("format") === "xlsx";
	return withContactBook(request, async ({ db, userId }) => {
		const grid = contactExportGrid(await exportContacts(db, userId, contactQueryFromUrl(request)));
		return new Response(xlsx ? gridToXlsx(grid) : gridToCsv(grid), {
			headers: {
				"Content-Type": xlsx ? XLSX_TYPE : "text/csv; charset=utf-8",
				"Content-Disposition": `attachment; filename="mailos-contacts-${new Date().toISOString().slice(0, 10)}.${xlsx ? "xlsx" : "csv"}"`,
				"Cache-Control": "no-store",
			},
		});
	});
}
