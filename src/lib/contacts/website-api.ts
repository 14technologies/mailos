import { NextResponse } from "next/server";
import { authenticateAdminApiKey } from "@/lib/api/admin-auth";
import type { ApiAuthResult } from "@/lib/api/key-auth-types";
import { getClientIp } from "@/lib/auth/client-ip";

/** Largest request body the upsert endpoint reads. */
export const MAX_CONTACT_BODY_BYTES = 64 * 1024;

type WebsiteApiAccess = { auth: ApiAuthResult; error: null } | { auth: null; error: NextResponse };

function tooMany() {
	return NextResponse.json({ error: "Too many requests, try again in a minute" }, { status: 429, headers: { "Retry-After": "60" } });
}

/** Shares the 120-a-minute limiter under its own keys. A limiter outage lets calls through: a lost customer is worse. */
async function allowed(env: CloudflareEnv, key: string): Promise<boolean> {
	if (!env.AGENT_RATE_LIMIT) return true;
	try {
		return (await env.AGENT_RATE_LIMIT.limit({ key })).success;
	} catch (error) {
		console.warn("Contacts API rate limiter unavailable", error);
		return true;
	}
}

/**
 * Checks the `contacts:write` key of a website calling /api/v1/contacts. Limited by address before the
 * key is looked up, so keys cannot be guessed quickly, and by key afterwards.
 */
export async function authorizeWebsiteRequest(env: CloudflareEnv, request: Request): Promise<WebsiteApiAccess> {
	if (!(await allowed(env, `contacts-ip:${getClientIp(request) ?? "unknown"}`))) return { auth: null, error: tooMany() };
	const auth = await authenticateAdminApiKey(env, request, "contacts:write");
	if (!auth) return { auth: null, error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
	if (!(await allowed(env, `contacts-key:${auth.keyId}`))) return { auth: null, error: tooMany() };
	return { auth, error: null };
}
