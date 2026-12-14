import { NextResponse } from "next/server";
import { z } from "zod";
import { hasAdminAccount } from "@/lib/auth/setup";
import { getCurrentUser } from "@/lib/auth/cookies";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getEnv } from "@/lib/cloudflare";
import { checkCloudflareToken } from "@/lib/setup/cloudflare-token-check";
import { hasStoredCloudflareToken, isStoredCloudflareToken, loadStoredCloudflareToken, saveStoredCloudflareToken } from "@/lib/setup/stored-cloudflare-token";

const bodySchema = z.object({ token: z.string().trim().min(20).max(200) });

/**
 * Before the first admin exists, whoever is running setup may save the token (the same window in
 * which they create the admin account). Afterwards only the primary admin may replace it.
 */
async function mayManageToken(env: CloudflareEnv, request: Request): Promise<boolean> {
	if (!(await hasAdminAccount(env).catch(() => true))) return true;
	const user = await getCurrentUser(env, request).catch(() => null);
	return !!user?.isPrimaryAdmin;
}

export async function GET(request: Request) {
	await loadStoredCloudflareToken(getEnv());
	const env = getEnv();
	if (!(await mayManageToken(env, request))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	const fromDeployment = (!!env.CF_TOKEN?.trim() && !isStoredCloudflareToken(env)) || (!!env.CF_API_KEY?.trim() && !!env.CF_EMAIL?.trim());
	return NextResponse.json(
		{ configured: fromDeployment || hasStoredCloudflareToken(), source: fromDeployment ? "deployment" : hasStoredCloudflareToken() ? "app" : null },
		{ headers: { "Cache-Control": "no-store" } },
	);
}

export async function POST(request: Request) {
	const env = getEnv();
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	if (!(await mayManageToken(env, request))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	const parsed = bodySchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: "Paste the whole token. It is about 40 characters long." }, { status: 400 });
	const token = parsed.data.token.replace(/^Bearer\s+/i, "");

	const result = await checkCloudflareToken(token);
	if (!result.usable) return NextResponse.json({ ...result, saved: false }, { status: 422 });
	await saveStoredCloudflareToken(env, token);
	return NextResponse.json({ ...result, saved: true });
}
