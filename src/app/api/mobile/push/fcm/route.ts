import { NextResponse } from "next/server";
import { z } from "zod";
import { getFcmDeviceKeyId, isFcmPushConfigured, registerPushDevice, unregisterFcmDevice } from "@/lib/push/native";
import { requireSessionUser } from "@/lib/api/auth";
import { getSessionFromToken, getSessionTokenFromRequestHeaders } from "@/lib/auth/session";
import { getEnv } from "@/lib/cloudflare";
import { readJsonBody } from "@/lib/http/request";

const registrationSchema = z.object({
	token: z.string().min(20).max(4096),
	previews: z.boolean().default(true),
});

async function authenticatedSession(env: CloudflareEnv, request: Request) {
	const auth = await requireSessionUser(env, request);
	if (auth.error) return { userId: null, sessionId: null, error: auth.error } as const;
	const session = await getSessionFromToken(env, getSessionTokenFromRequestHeaders(request));
	if (!session || session.userId !== auth.user.id) {
		return { userId: null, sessionId: null, error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) } as const;
	}
	return { userId: auth.user.id, sessionId: session.id, error: null } as const;
}

/** Registers Android's FCM token against the signed-in WebView session. */
export async function PUT(request: Request) {
	const env = getEnv();
	const auth = await authenticatedSession(env, request);
	if (auth.error) return auth.error;
	const parsed = registrationSchema.safeParse(await readJsonBody(request, 8 * 1024).catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: "Invalid FCM registration" }, { status: 400 });
	const keyId = await getFcmDeviceKeyId(env, auth.userId, auth.sessionId);
	const origin = new URL(request.url).origin;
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
