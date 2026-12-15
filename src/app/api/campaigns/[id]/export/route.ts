import { requireSessionUser } from "@/lib/api/auth";
import { getEnv } from "@/lib/cloudflare";
import { exportCampaignCsv } from "@/lib/campaigns/service";
import { campaignErrorResponse } from "../../errors";

type Params = { params: Promise<{ id: string }> };

/** The campaign's results as a CSV file, one line per row of the uploaded spreadsheet. */
export async function GET(request: Request, { params }: Params) {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return error;
	const { id } = await params;
	try {
		const csv = await exportCampaignCsv(env, user.id, id);
		return new Response("﻿" + csv, {
			headers: {
				"content-type": "text/csv; charset=utf-8",
				"content-disposition": `attachment; filename="campaign-${id}-results.csv"`,
				"cache-control": "no-store",
			},
		});
	} catch (cause) {
		return campaignErrorResponse(cause);
	}
}
