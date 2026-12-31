import { NextResponse } from "next/server";
import { z } from "zod";
import { getFcmDeviceKeyId, hasFreshFcmRegistration, isFcmPushConfigured, registerPushDevice, unregisterFcmDevice } from "@/lib/push/native";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { getSessionFromToken, getSessionTokenFromRequestHeaders } from "@/lib/auth/session";
import { getEnv } from "@/lib/cloudflare";
import { readJsonBody } from "@/lib/http/request";

const registrationSchema = z.object({
	token: z.string().min(20).max(4096),
	previews: z.boolean().default(true),
});

async function authenticatedSession(env: CloudflareEnv, request: Request) {
	let token: string | undefined;
	try { token = getSessionTokenFromRequestHeaders(request); }
	catch { token = undefined; }
	const session = await getSessionFromToken(env, token);
	const [user] = session ? await getDb(env).select({ id: users.id, disabled: users.disabled, deletedAt: users.deletedAt }).from(users).where(eq(users.id, session.userId)).limit(1) : [];
	if (!session || !user || user.disabled || user.deletedAt) {
		return { userId: null, sessionId: null, error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) } as const;
	}
	return { userId: user.id, sessionId: session.id, error: null } as const;
}

/** Registers Android's FCM token against the signed-in WebView session. */
export async function PUT(request: Request) {
	const env = getEnv();
	const auth = await authenticatedSession(env, request);
	if (auth.error) return auth.error;
	const parsed = registrationSchema.safeParse(await readJsonBody(request, 8 * 1024).catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: "Invalid FCM registration" }, { status: 400 });
	const origin = new URL(request.url).origin;
	if (await hasFreshFcmRegistration(env, { userId: auth.userId, sessionId: auth.sessionId, token: parsed.data.token, previews: parsed.data.previews, origin })) {
		return NextResponse.json({ ok: true, deliverable: isFcmPushConfigured(env) });
	}
	const keyId = await getFcmDeviceKeyId(env, auth.userId, auth.sessionId);
	await registerPushDevice(env, auth.userId, keyId, {
		platform: "fcm",
		sessionId: auth.sessionId,
		token: parsed.data.token,
		environment: "production",
		topic: "com.fourteen.mailos",
		publicKey: null,
		previews: parsed.data.previews,
		clientRef: origin,
	});
	return NextResponse.json({ ok: true, deliverable: isFcmPushConfigured(env) });
}

/** Removes this Android installation's token and its server-side device key. */
export async function DELETE(request: Request) {
	const env = getEnv();
	const auth = await authenticatedSession(env, request);
	if (auth.error) return auth.error;
	await unregisterFcmDevice(env, auth.userId, auth.sessionId);
	return NextResponse.json({ ok: true });
}
