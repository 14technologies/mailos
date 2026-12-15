import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getEnv } from "@/lib/cloudflare";
import { deleteSession, getUserFromSession, SESSION_COOKIE } from "@/lib/auth/session";
import { ACCOUNTS_COOKIE, cookieOptions, isSameOrigin, parseAccountTokens, resolveAccounts, serializeAccountTokens } from "@/lib/auth/accounts";
import { recordAuthActivity } from "@/lib/auth/activity";

export async function POST(request: Request) {
	const env = getEnv();
	const jar = await cookies();
	const authorization = request.headers.get("Authorization");
	const bearerToken = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : undefined;
	const token = bearerToken || jar.get(SESSION_COOKIE)?.value;

	// "Sign out of all accounts": end every session this browser holds.
	if (new URL(request.url).searchParams.get("all") === "1") {
		if (!isSameOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
		const tokens = Array.from(new Set(parseAccountTokens(jar.get(ACCOUNTS_COOKIE)?.value).concat(token ?? [])));
		for (const entry of tokens) {
			const user = await getUserFromSession(env, entry);
			if (user) await recordAuthActivity(env, { action: "auth.logout", userId: user.id, request });
			await deleteSession(env, entry);
		}
		const response = NextResponse.json({ ok: true });
		response.headers.set("Cache-Control", "no-store");
		response.cookies.set(SESSION_COOKIE, "", cookieOptions(0));
		response.cookies.set(ACCOUNTS_COOKIE, "", cookieOptions(0));
		return response;
	}

	if (token) {
		const user = await getUserFromSession(env, token);
		if (user) await recordAuthActivity(env, { action: "auth.logout", userId: user.id, request });
		await deleteSession(env, token);
	}

	// Drop this account from the browser's set; promote another one if present.
	const remaining = await resolveAccounts(
		env,
		parseAccountTokens(jar.get(ACCOUNTS_COOKIE)?.value).filter((entry) => entry !== token),
	);
	const next = remaining[remaining.length - 1];
	const response = NextResponse.json({ ok: true, ...(next ? { token: next.token, redirect: "/inbox" } : {}) });
	response.headers.set("Cache-Control", "no-store");
	response.cookies.set(SESSION_COOKIE, next?.token ?? "", cookieOptions(next ? undefined : 0));
	response.cookies.set(
		ACCOUNTS_COOKIE,
		serializeAccountTokens(remaining.map((account) => account.token)),
		cookieOptions(remaining.length ? undefined : 0),
	);
	return response;
}
