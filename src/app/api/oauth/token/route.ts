import { allowAgentRequest } from "@/lib/agent/rate-limit";
import { getEnv } from "@/lib/cloudflare";
import { exchangeAuthorizationCode, oauthCorsHeaders, oauthJson } from "@/lib/mcp/oauth";

async function readForm(request: Request): Promise<URLSearchParams> {
	const type = request.headers.get("Content-Type") ?? "";
	if (type.includes("application/json")) {
		const body = await request.json().catch(() => ({})) as Record<string, unknown>;
		return new URLSearchParams(Object.entries(body).filter(([, value]) => typeof value === "string") as [string, string][]);
	}
	return new URLSearchParams(await request.text());
}

/** Exchanges the one-time code from the "Allow access" screen for an MCP access token. */
export async function POST(request: Request) {
	const env = getEnv();
	const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
	if (!await allowAgentRequest(env, `oauth-token:${ip}`)) return oauthJson({ error: "slow_down" }, 429);
	const form = await readForm(request);
	let clientId = form.get("client_id") ?? "";
	// client_secret_basic: the client id may come in the Authorization header (registered clients have no secret).
	const basic = request.headers.get("Authorization");
	if (!clientId && basic?.startsWith("Basic ")) {
		try { clientId = decodeURIComponent(atob(basic.slice(6)).split(":")[0] ?? ""); } catch { /* ignored */ }
	}
	const grantType = form.get("grant_type");
	if (grantType !== "authorization_code") return oauthJson({ error: "unsupported_grant_type", error_description: "Only authorization_code is supported. Connect again to get a new token." }, 400);
	const result = await exchangeAuthorizationCode(env, { code: form.get("code") ?? "", clientId, redirectUri: form.get("redirect_uri") ?? "", codeVerifier: form.get("code_verifier") ?? "" });
	if (!result) return oauthJson({ error: "invalid_grant", error_description: "The code is invalid, expired or already used." }, 400);
	return oauthJson({ access_token: result.accessToken, token_type: "Bearer", scope: result.scopes.join(" ") });
}

export function OPTIONS() {
	return new Response(null, { status: 204, headers: oauthCorsHeaders() });
}
