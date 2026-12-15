import { allowAgentRequest } from "@/lib/agent/rate-limit";
import { getEnv } from "@/lib/cloudflare";
import { oauthCorsHeaders, oauthJson, registerClient } from "@/lib/mcp/oauth";

/** Dynamic client registration (RFC 7591): an AI app registers itself before asking a person for access. */
export async function POST(request: Request) {
	const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
	if (!await allowAgentRequest(getEnv(), `oauth-register:${ip}`)) return oauthJson({ error: "slow_down", error_description: "Too many registrations. Try again in a minute." }, 429);
	const result = registerClient(await request.json().catch(() => null));
	if (!result.ok) return oauthJson({ error: result.error, error_description: result.description }, 400);
	return oauthJson(result.response, 201);
}

export function OPTIONS() {
	return new Response(null, { status: 204, headers: oauthCorsHeaders() });
}
