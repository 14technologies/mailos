import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/auth";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getEnv } from "@/lib/cloudflare";
import { sendCampaignTest } from "@/lib/campaigns/service";
import { campaignErrorResponse } from "../../errors";

type Params = { params: Promise<{ id: string }> };

/** Sends the first recipient's message to the sender's own address, marked [Test]. */
export async function POST(request: Request, { params }: Params) {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const { id } = await params;
	try {
		return NextResponse.json(await sendCampaignTest(env, user.id, id));
	} catch (cause) {
		return campaignErrorResponse(cause);
	}
}
