import { NextResponse } from "next/server";
import { CampaignError } from "@/lib/campaigns/service";

export function campaignErrorResponse(error: unknown) {
	if (error instanceof CampaignError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
	console.error("Campaign request failed", error);
	return NextResponse.json({ error: error instanceof Error ? error.message : "Something went wrong" }, { status: 500 });
}
