import { getEnv } from "@/lib/cloudflare";
import { authorizationServerMetadata, oauthCorsHeaders, oauthIssuer, oauthJson } from "@/lib/mcp/oauth";

/** OAuth server metadata (RFC 8414) for AI apps connecting to the MCP server. */
export function GET(request: Request) {
	return oauthJson(authorizationServerMetadata(oauthIssuer(getEnv(), request)));
}

export function OPTIONS() {
	return new Response(null, { status: 204, headers: oauthCorsHeaders() });
}
