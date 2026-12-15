import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { getUserFromSession, SESSION_COOKIE } from "@/lib/auth/session";
import { getEnv } from "@/lib/cloudflare";
import { listAccessibleMailboxes } from "@/lib/mailboxes/access";
import { parseScopeParam } from "@/lib/mcp/oauth";
import { authPageMetadata } from "../../auth-metadata";
import { checkAuthorizeRequest } from "./params";
import { OAuthConsentClient } from "./consent-client";

export const dynamic = "force-dynamic";

export const generateMetadata = () => authPageMetadata("oauth.title");

/** The "Allow access" screen an AI app (Claude, ChatGPT, …) opens when it connects to MailOS. */
export default async function OAuthAuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
	const query = await searchParams;
	const env = getEnv();
	const headerList = await headers();
	const host = headerList.get("x-forwarded-host") ?? headerList.get("host") ?? "localhost";
	const proto = headerList.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
	const request = new Request(`${proto}://${host}/oauth/authorize`, { headers: headerList });
	const checked = await checkAuthorizeRequest(query, request);
	if (checked.kind === "redirect-error") redirect(checked.redirect);
	if (checked.kind === "show-error") return <OAuthConsentClient error={checked.message} />;

	const user = await getUserFromSession(env, (await cookies()).get(SESSION_COOKIE)?.value);
	if (!user || user.disabled) {
		const here = `/oauth/authorize?${new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => typeof entry[1] === "string")).toString()}`;
		redirect(`/login?next=${encodeURIComponent(here)}`);
	}
	const mailboxes = (await listAccessibleMailboxes(getDb(env), user))
		.filter((mailbox) => !mailbox.disabled)
		.map((mailbox) => ({ id: mailbox.id, address: `${mailbox.localPart}@${mailbox.hostname}` }));
	const requested = parseScopeParam(checked.params.scope);
	return <OAuthConsentClient
		client={{ name: checked.client.name, returnHost: new URL(checked.params.redirectUri).host || new URL(checked.params.redirectUri).protocol }}
		params={checked.params}
		account={user.email}
		mailboxes={mailboxes}
		requestedScopes={requested}
	/>;
}
