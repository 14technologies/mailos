import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/auth";
import { getEnv } from "@/lib/cloudflare";
import { listSuppressions } from "@/lib/campaigns/service";
import { campaignErrorResponse } from "../errors";

/** Addresses that unsubscribed from this account's campaigns. */
export async function GET(request: Request) {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return error;
	try {
		const rows = await listSuppressions(env, user.id);
		return NextResponse.json({ suppressions: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) });
	} catch (cause) {
		return campaignErrorResponse(cause);
	}
}
