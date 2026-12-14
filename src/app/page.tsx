import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/cookies";
import { hasAdminAccount } from "@/lib/auth/setup";
import { getEnv } from "@/lib/cloudflare";

export const dynamic = "force-dynamic";

/**
 * MailOS is a team's own webmail, so its address opens the app like Gmail or Outlook:
 * the inbox when signed in, first-run setup on a new install, otherwise sign-in.
 * (The old developer landing page offered "Create account", which only led to sign-in.)
 */
export default async function HomePage() {
	const env = getEnv();
	// A session or database failure must not take the address down; fall through to sign-in.
	const user = await getCurrentUser(env).catch(() => null);
	if (user) redirect("/inbox");
	const installed = await hasAdminAccount(env).catch(() => true);
	redirect(installed ? "/login" : "/setup");
}
