import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/auth";
import { parseListLimit } from "@/lib/api/list-limit";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getEnv } from "@/lib/cloudflare";
import { deleteCampaign, getCampaign, listCampaignRecipients, setCampaignState, updateCampaign } from "@/lib/campaigns/service";
import type { CampaignRecipientStatus, CampaignSettings } from "@/lib/campaigns/types";
import { campaignErrorResponse } from "../errors";

type Params = { params: Promise<{ id: string }> };
const STATUSES = new Set(["pending", "queued", "sent", "failed", "skipped", "unsubscribed"]);

export async function GET(request: Request, { params }: Params) {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return error;
	const { id } = await params;
	const url = new URL(request.url);
	const status = url.searchParams.get("status");
	try {
		const [campaign, recipients] = await Promise.all([
			getCampaign(env, user.id, id),
			listCampaignRecipients(env, user.id, id, {
				status: status && STATUSES.has(status) ? status as CampaignRecipientStatus : null,
				offset: Math.trunc(Number(url.searchParams.get("offset") ?? 0)) || 0,
				limit: parseListLimit(url.searchParams.get("limit"), 100, 500),
			}),
		]);
		return NextResponse.json({ campaign, recipients });
	} catch (cause) {
		return campaignErrorResponse(cause);
	}
}

/** `{ action: "start" | "pause" | "resume" | "cancel" }`, or changes to the name, template or settings. */
export async function PATCH(request: Request, { params }: Params) {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const { id } = await params;
	let body: { action?: string; name?: string; subjectTemplate?: string; bodyTemplate?: string; settings?: Partial<CampaignSettings> };
	try {
		body = await request.json() as typeof body;
	} catch {
		return NextResponse.json({ error: "Invalid request" }, { status: 400 });
	}
	try {
		if (body.action) {
			if (!["start", "pause", "resume", "cancel"].includes(body.action)) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
			return NextResponse.json({ campaign: await setCampaignState(env, user.id, id, body.action as "start") });
		}
		return NextResponse.json({ campaign: await updateCampaign(env, user.id, id, body) });
	} catch (cause) {
		return campaignErrorResponse(cause);
	}
}

export async function DELETE(request: Request, { params }: Params) {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const { id } = await params;
	try {
		await deleteCampaign(env, user.id, id);
		return NextResponse.json({ ok: true });
	} catch (cause) {
		return campaignErrorResponse(cause);
	}
}
