import { getEnv } from "@/lib/cloudflare";
import { oauthIssuer, resolveClient, type OAuthClient } from "@/lib/mcp/oauth";

export interface AuthorizeParams {
	clientId: string;
	redirectUri: string;
	codeChallenge: string;
	state: string | null;
	scope: string | null;
}

export type CheckedRequest =
	| { kind: "ok"; client: OAuthClient; params: AuthorizeParams }
	/** No trustworthy redirect URI: show the problem instead of redirecting anywhere. */
	| { kind: "show-error"; message: string }
	/** The redirect URI is the client's own: tell the AI app through it. */
	| { kind: "redirect-error"; redirect: string };

export function errorRedirect(redirectUri: string, error: string, state: string | null, issuer: string, description?: string): string {
	const url = new URL(redirectUri);
	url.searchParams.set("error", error);
	if (description) url.searchParams.set("error_description", description);
	if (state) url.searchParams.set("state", state);
	url.searchParams.set("iss", issuer);
	return url.toString();
}

/** Checks an authorization request the way OAuth 2.1 asks, before anything is shown to the person. */
export async function checkAuthorizeRequest(input: URLSearchParams | Record<string, string | undefined>, request: Request): Promise<CheckedRequest> {
	const get = (name: string) => (input instanceof URLSearchParams ? input.get(name) : input[name]) ?? null;
	const clientId = get("client_id") ?? "";
	const client = await resolveClient(clientId);
	if (!client) return { kind: "show-error", message: "This app is not registered with MailOS. Remove the connector in the AI app and add it again." };
	const redirectUri = get("redirect_uri") ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : "");
	if (!redirectUri || !client.redirectUris.includes(redirectUri)) return { kind: "show-error", message: "The app asked to return to an address it did not register." };
	const issuer = oauthIssuer(getEnv(), request);
	const state = get("state");
	if (get("response_type") !== "code") return { kind: "redirect-error", redirect: errorRedirect(redirectUri, "unsupported_response_type", state, issuer) };
	const codeChallenge = get("code_challenge") ?? "";
	if (!/^[A-Za-z0-9_-]{43}$/.test(codeChallenge) || get("code_challenge_method") !== "S256") return { kind: "redirect-error", redirect: errorRedirect(redirectUri, "invalid_request", state, issuer, "PKCE with S256 is required.") };
	const resource = get("resource");
	if (resource && resource.replace(/\/+$/, "") !== `${issuer}/mcp` && resource.replace(/\/+$/, "") !== issuer) return { kind: "redirect-error", redirect: errorRedirect(redirectUri, "invalid_target", state, issuer) };
	return { kind: "ok", client, params: { clientId, redirectUri, codeChallenge, state, scope: get("scope") } };
}
