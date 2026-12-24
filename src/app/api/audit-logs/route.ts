import { NextResponse } from "next/server";
import { loadActivity } from "@/app/api/activity/utils";

/** Query: `show` = sign-ins (default), security, sent, mail or all; `limit` = 1 to 200. */
export async function GET(request: Request) {
	const activity = await loadActivity(request);
	if (activity.error) return activity.error;
	return NextResponse.json({ auditLogs: activity.rows });
}
