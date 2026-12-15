import { z } from "zod";
import { getDb } from "@/db";
import { checkAuthorizeRequest, errorRedirect } from "@/app/(auth)/oauth/authorize/params";
import { getCurrentUser } from "@/lib/auth/cookies";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getEnv } from "@/lib/cloudflare";
import { getMailboxAccessLevel } from "@/lib/mailboxes/access";
import { createAuthorizationCode, MCP_OAUTH_SCOPES, oauthIssuer } from "@/lib/mcp/oauth";

const bodySchema = z.object({
	decision: z.enum(["allow", "deny"]),
	params: z.object({ client_id: z.string().max(4000), redirect_uri: z.string().max(500), code_challenge: z.string().max(200), state: z.string().max(2000).optional(), scope: z.string().max(500).optional(), resource: z.string().max(500).optional() }),
	scopes: z.array(z.enum(MCP_OAUTH_SCOPES)).max(MCP_OAUTH_SCOPES.length),
	mailboxIds: z.array(z.string().max(100)).max(30),
});

/** The person's answer on the "Allow access" screen. Returns where the browser goes next. */
export async function POST(request: Request) {
	const env = getEnv();
	if (!hasValidSessionMutationOrigin(request)) return Response.json({ error: "Invalid origin" }, { status: 403 });
	// Only a signed-in browser session may allow access, never an API or MCP key.
	if (request.headers.get("Authorization")) return Response.json({ error: "Sign in to MailOS in the browser" }, { status: 401 });
	const user = await getCurrentUser(env, request);
	if (!user || user.disabled) return Response.json({ error: "Sign in to MailOS first" }, { status: 401 });
	const parsed = bodySchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
	const { decision, params, mailboxIds } = parsed.data;
	const checked = await checkAuthorizeRequest({ ...params, response_type: "code", code_challenge_method: "S256" }, request);
	if (checked.kind === "show-error") return Response.json({ error: checked.message }, { status: 400 });
	if (checked.kind === "redirect-error") return Response.json({ redirect: checked.redirect });
	const issuer = oauthIssuer(env, request);
	if (decision === "deny") return Response.json({ redirect: errorRedirect(checked.params.redirectUri, "access_denied", checked.params.state, issuer, "The person did not allow access.") });

	const scopes = [...new Set(parsed.data.scopes)];
	const mailScopes = scopes.filter((scope) => !scope.startsWith("mcp:calendar-"));
	const uniqueMailboxes = [...new Set(mailboxIds)];
	if (!scopes.length) return Response.json({ error: "Choose at least one permission." }, { status: 400 });
	if (mailScopes.length && !uniqueMailboxes.length) return Response.json({ error: "Choose at least one mailbox." }, { status: 400 });
	const db = getDb(env);
	for (const mailboxId of uniqueMailboxes) if (!(await getMailboxAccessLevel(db, user, mailboxId))?.canRead) return Response.json({ error: "Mailbox not found." }, { status: 403 });

	const code = await createAuthorizationCode(env, { client: checked.client, redirectUri: checked.params.redirectUri, codeChallenge: checked.params.codeChallenge, userId: user.id, scopes, mailboxIds: mailScopes.length ? uniqueMailboxes : [] });
	const target = new URL(checked.params.redirectUri);
	target.searchParams.set("code", code);
	if (checked.params.state) target.searchParams.set("state", checked.params.state);
	target.searchParams.set("iss", issuer);
	return Response.json({ redirect: target.toString() });
}
