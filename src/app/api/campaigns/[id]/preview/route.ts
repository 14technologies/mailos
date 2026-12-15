import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/auth";
import { getEnv } from "@/lib/cloudflare";
import { previewCampaign } from "@/lib/campaigns/service";
import { campaignErrorResponse } from "../../errors";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return error;
	const { id } = await params;
	const row = Number(new URL(request.url).searchParams.get("row") ?? 0) || undefined;
	try {
		return NextResponse.json(await previewCampaign(env, user.id, id, row));
	} catch (cause) {
		return campaignErrorResponse(cause);
	}
}
