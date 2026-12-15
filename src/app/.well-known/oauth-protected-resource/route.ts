import { getEnv } from "@/lib/cloudflare";
import { oauthCorsHeaders, oauthIssuer, oauthJson, protectedResourceMetadata } from "@/lib/mcp/oauth";

/** Tells AI apps that the MCP server at /mcp signs people in through this MailOS server (RFC 9728). */
export function GET(request: Request) {
	return oauthJson(protectedResourceMetadata(oauthIssuer(getEnv(), request)));
}

export function OPTIONS() {
	return new Response(null, { status: 204, headers: oauthCorsHeaders() });
}
