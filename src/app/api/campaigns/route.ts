import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/auth";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getEnv } from "@/lib/cloudflare";
import { createCampaign, listCampaigns } from "@/lib/campaigns/service";
import type { CreateCampaignInput } from "@/lib/campaigns/types";
import { campaignErrorResponse } from "./errors";

export async function GET(request: Request) {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return error;
	try {
		return NextResponse.json({ campaigns: await listCampaigns(env, user.id) });
	} catch (cause) {
		return campaignErrorResponse(cause);
	}
}

/** Creates a draft campaign from the parsed spreadsheet rows. Nothing is sent until it is started. */
export async function POST(request: Request) {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	let body: CreateCampaignInput;
	try {
		body = await request.json() as CreateCampaignInput;
	} catch {
		return NextResponse.json({ error: "Invalid request" }, { status: 400 });
	}
	try {
		const campaign = await createCampaign(env, user.id, body, new URL(request.url).origin);
		return NextResponse.json({ campaign }, { status: 201 });
	} catch (cause) {
		return campaignErrorResponse(cause);
	}
}
