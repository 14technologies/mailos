import { getEnv } from "@/lib/cloudflare";
import { authenticateMcpRequest } from "@/lib/mcp/auth";
import { createMailOSMcpHandler } from "@/lib/mcp/server";
import { allowAgentRequest } from "@/lib/agent/rate-limit";
import { oauthIssuer } from "@/lib/mcp/oauth";

/**
 * Browser-based MCP clients (the MCP Inspector, web chat apps) call this endpoint from another origin, so it
 * answers CORS preflights and exposes the headers they need. This is safe because only a Bearer key
 * authenticates /mcp: cookies never do, so a page on another origin cannot ride on a signed-in session.
 */
const CORS_HEADERS: Record<string, string> = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
	"Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID",
	"Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id, MCP-Protocol-Version",
	"Access-Control-Max-Age": "86400",
};

function withCors(response: Response): Response {
	const headers = new Headers(response.headers);
	for (const [name, value] of Object.entries(CORS_HEADERS)) headers.set(name, value);
	return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export function OPTIONS() {
	return new Response(null, { status: 204, headers: CORS_HEADERS });
}

async function handle(request: Request) {
	return withCors(await handleMcp(request));
}

async function handleMcp(request: Request) {
	const url = new URL(request.url);
	const env = getEnv();
	const appUrl = env.APP_URL ? new URL(env.APP_URL) : null;
	const forwardedHost = (request.headers.get("x-forwarded-host")?.split(",")[0] ?? request.headers.get("Host") ?? "").trim();
	if (appUrl && forwardedHost !== appUrl.host && url.host !== appUrl.host) return new Response(`Invalid host. Connect to ${appUrl.origin}/mcp.`, { status: 403 });
	const effectiveOrigin = appUrl && forwardedHost === appUrl.host ? appUrl.origin : url.origin;
	const principal = await authenticateMcpRequest(env, request);
	// AI apps that connect by URL read this header to find the MailOS sign-in (RFC 9728).
	if (!principal) return new Response("Unauthorized", { status: 401, headers: { "WWW-Authenticate": `Bearer resource_metadata="${oauthIssuer(env, request)}/.well-known/oauth-protected-resource"` } });
	if (!await allowAgentRequest(env, `mcp:${principal.keyId}`)) return new Response("Rate limit exceeded", { status: 429 });
	const handler = createMailOSMcpHandler(env, principal, effectiveOrigin, request.headers.get("Authorization") ?? "");
	try { return await handler.fetch(request); }
	finally { await handler.close(); }
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
