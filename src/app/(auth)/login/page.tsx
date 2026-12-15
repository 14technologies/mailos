import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthGuard } from "@/components/auth/auth-guard";
import { hasAdminAccount } from "@/lib/auth/setup";
import { getUserFromSession, SESSION_COOKIE } from "@/lib/auth/session";
import { getEnv } from "@/lib/cloudflare";
import { authPageMetadata } from "../auth-metadata";
import { findPrimaryWebmailUrl } from "@/lib/domains/webmail-domain";
import { LoginClient } from "./login-client";

export const dynamic = "force-dynamic";

export const generateMetadata = () => authPageMetadata("auth.signIn");

/** Where to go after signing in: only a page of this app (used by the "Allow access" screen for AI apps). */
function safeNext(value: string | undefined): string | null {
	if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\") || value.length > 6000) return null;
	return value;
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ add?: string; next?: string }> }) {
	const params = await searchParams;
	const adding = params.add === "1";
	const next = safeNext(params.next);
	const env = getEnv();
	if (!(await hasAdminAccount(env))) redirect("/setup");
	const cookieStore = await cookies();
	const user = await getUserFromSession(env, cookieStore.get(SESSION_COOKIE)?.value);
	if (user && !user.disabled && !adding) redirect(next ?? "/inbox");
	// Opened on *.workers.dev: point people at the business's own mail.<domain> address.
	const webmailUrl = adding ? null : await findPrimaryWebmailUrl(env, (await headers()).get("host"));

	return (
		<AuthGuard mode="public" allowAuthenticated={adding}>
			<LoginClient adding={adding} webmailUrl={webmailUrl} next={next} />
		</AuthGuard>
	);
}
