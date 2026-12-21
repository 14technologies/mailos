import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { authorizeWebsiteRequest } from "@/lib/contacts/website-api";

/** Lets a connected website check that its key works. */
export async function GET(request: Request) {
	const access = await authorizeWebsiteRequest(getEnv(), request);
	if (access.error) return access.error;
	return NextResponse.json({ ok: true });
}
