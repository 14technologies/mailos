import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getEnv } from "@/lib/cloudflare";
import { ACCOUNTS_COOKIE, parseAccountTokens, resolveAccounts } from "@/lib/auth/accounts";
import { getSessionTokenFromRequestHeaders } from "@/lib/auth/session";
import { getDb } from "@/db";
import { countInboxUnread } from "@/lib/auth/account-unread";

/** Accounts signed in on this browser. Tokens are never returned. */
export async function GET(request: Request) {
	const env = getEnv();
	const jar = await cookies();
	const active = getSessionTokenFromRequestHeaders(request);
	// Include the current session so accounts signed in before this cookie existed still list.
	const accounts = await resolveAccounts(
		env,
		Array.from(new Set(parseAccountTokens(jar.get(ACCOUNTS_COOKIE)?.value).concat(active ?? []))),
	);
	const db = getDb(env);
	// Unread counts let people see which account has new mail before switching.
	// A count that fails to load is left out rather than failing the list.
	const unread = await Promise.all(accounts.map((account) =>
		countInboxUnread(db, { id: account.userId, email: account.email, role: account.role }).catch(() => null),
	));
	const response = NextResponse.json({
		accounts: accounts.map(({ token, avatarKey, role, ...account }, index) => ({ ...account, active: token === active, unread: unread[index] })),
	});
	response.headers.set("Cache-Control", "no-store");
	return response;
}
