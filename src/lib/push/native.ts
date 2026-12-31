import { and, eq, gt, inArray, isNull, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { apiKeys, pushDevices } from "@/db/schema";
import { createDeviceKey } from "@/lib/auth/device-keys";
import { newId } from "@/lib/ids";
import type { CalendarReminderNotification, NewMessageNotification } from "@/lib/realtime/types";
import { encryptPreview, importApnsKey, signApnsJwt } from "./native-crypto";
import { isRelayHandle, relayBaseUrl, sendViaRelay } from "./relay";

/**
 * Native push relay for the mobile apps (APNs). Configured with the
 * `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_PRIVATE_KEY` (the .p8 contents)
 * secrets; without them registrations are kept but nothing is sent.
 */
type ApnsConfig = { keyId: string; teamId: string; privateKey: string };

function apnsConfig(env: CloudflareEnv): ApnsConfig | null {
	const keyId = env.APNS_KEY_ID?.trim();
	const teamId = env.APNS_TEAM_ID?.trim();
	const privateKey = env.APNS_PRIVATE_KEY?.trim();
	return keyId && teamId && privateKey ? { keyId, teamId, privateKey } : null;
}

/** Whether this server can deliver a push at all: with its own APNs key or through a relay. */
export function isNativePushConfigured(env: CloudflareEnv): boolean {
	return apnsConfig(env) !== null || relayBaseUrl(env) !== null || fcmConfig(env) !== null;
}

/** Whether a registration with this token can be delivered: a relay handle needs the relay, an APNs token needs a key. */
export function canDeliverTo(env: CloudflareEnv, token: string): boolean {
	return isRelayHandle(token) ? relayBaseUrl(env) !== null : apnsConfig(env) !== null;
}

type FcmConfig = { projectId: string; clientEmail: string; privateKey: string; tokenUri: string };
function fcmConfig(env: CloudflareEnv): FcmConfig | null {
	try {
		const value = env.FCM_SERVICE_ACCOUNT_JSON?.trim();
		if (!value) return null;
		const service = JSON.parse(value) as { project_id?: string; client_email?: string; private_key?: string; token_uri?: string };
		if (!service.project_id || !service.client_email || !service.private_key) return null;
		return { projectId: service.project_id, clientEmail: service.client_email, privateKey: service.private_key, tokenUri: service.token_uri || "https://oauth2.googleapis.com/token" };
	} catch {
		return null;
	}
}

export function isFcmPushConfigured(env: CloudflareEnv): boolean {
	return fcmConfig(env) !== null;
}

export async function getFcmDeviceKeyId(env: CloudflareEnv, userId: string, sessionId: string): Promise<string> {
	const name = `MailOS Android ${sessionId}`;
	const db = getDb(env);
	const [existing] = await db.select({ id: apiKeys.id }).from(apiKeys)
		.where(and(eq(apiKeys.userId, userId), eq(apiKeys.kind, "device"), eq(apiKeys.name, name))).limit(1);
	if (existing) return existing.id;
	return (await createDeviceKey(env, userId, name)).id;
}

/** An identical FCM registration from a page reload need not rewrite the device row. Still check
 * the live session/device-key binding, and periodically refresh so a changed or revoked registration
 * is never mistaken for one we can skip. This cache is the database, not a cross-request promise. */
export async function hasFreshFcmRegistration(
	env: CloudflareEnv,
	input: { userId: string; sessionId: string; token: string; previews: boolean; origin: string },
): Promise<boolean> {
	const [registration] = await getDb(env).select({ id: pushDevices.id }).from(pushDevices)
		.innerJoin(apiKeys, eq(apiKeys.id, pushDevices.apiKeyId))
		.where(and(
			eq(pushDevices.userId, input.userId), eq(pushDevices.sessionId, input.sessionId),
			eq(pushDevices.platform, "fcm"), eq(pushDevices.token, input.token),
			eq(pushDevices.previews, input.previews), eq(pushDevices.clientRef, input.origin),
			eq(pushDevices.environment, "production"), eq(pushDevices.topic, "com.fourteen.mailos"),
			isNull(pushDevices.publicKey), gt(pushDevices.updatedAt, new Date(Date.now() - 12 * 60 * 60_000)),
			eq(apiKeys.userId, input.userId), eq(apiKeys.kind, "device"),
			eq(apiKeys.name, `MailOS Android ${input.sessionId}`),
		)).limit(1);
	return !!registration;
}

/** APNs accepts a provider token for up to an hour; refresh well before. */
let cachedToken: { value: string; keyId: string; expiresAt: number } | null = null;

async function providerToken(config: ApnsConfig): Promise<string> {
	const now = Date.now();
	if (cachedToken && cachedToken.keyId === config.keyId && cachedToken.expiresAt > now) return cachedToken.value;
	const key = await importApnsKey(config.privateKey);
	const value = await signApnsJwt(key, config.keyId, config.teamId, Math.floor(now / 1000));
	cachedToken = { value, keyId: config.keyId, expiresAt: now + 45 * 60 * 1000 };
	return value;
}

let cachedFcmToken: { value: string; account: string; expiresAt: number } | null = null;
function base64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function fcmAccessToken(config: FcmConfig): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	if (cachedFcmToken?.account === config.clientEmail && cachedFcmToken.expiresAt > now + 60) return cachedFcmToken.value;
	const pem = config.privateKey.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
	const binary = atob(pem);
	const keyBytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
	const key = await crypto.subtle.importKey("pkcs8", keyBytes, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
	const header = base64Url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
	const claim = base64Url(new TextEncoder().encode(JSON.stringify({ iss: config.clientEmail, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: config.tokenUri, iat: now, exp: now + 3600 })));
	const unsigned = `${header}.${claim}`;
	const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
	const assertion = `${unsigned}.${base64Url(signature)}`;
	const response = await fetch(config.tokenUri, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(),
	});
	if (!response.ok) throw new Error(`Google OAuth token request failed (${response.status})`);
	const result = await response.json() as { access_token?: string; expires_in?: number };
	if (!result.access_token) throw new Error("Google OAuth token response did not include an access token");
	cachedFcmToken = { value: result.access_token, account: config.clientEmail, expiresAt: now + (result.expires_in ?? 3600) };
	return result.access_token;
}

type FcmMessage = { data: Record<string, string>; ttlSeconds: number };

function fcmMailMessage(device: typeof pushDevices.$inferSelect, message: NewMessageNotification): FcmMessage {
	return {
		ttlSeconds: 86_400,
		data: {
			title: device.previews ? (message.fromName || message.from || "New email") : "MailOS",
			body: device.previews ? (message.subject || "New message") : "New message",
			url: `${(device.clientRef || "").replace(/\/$/, "")}/inbox/${encodeURIComponent(message.messageId)}`,
			messageId: message.messageId,
			mailboxId: message.mailboxId,
			// Gmail-style notifications (app 1.0.15+): sender, subject and a preview, with actions.
			...(device.previews ? {
				sender: message.fromName || message.from || "",
				fromAddr: message.from || "",
				subject: message.subject || "",
				snippet: (message.snippet || "").slice(0, 400),
			} : {}),
		},
	};
}

/** Sent without a messageId: app versions that only know mail skip it instead of showing it as an email. */
export function fcmReminderMessage(device: Pick<typeof pushDevices.$inferSelect, "previews" | "clientRef">, reminder: CalendarReminderNotification): FcmMessage {
	return {
		ttlSeconds: 3_600,
		data: {
			kind: "calendar_reminder",
			reminderId: reminder.eventId,
			title: device.previews ? reminder.title : "MailOS",
			body: device.previews ? reminder.summary : "Calendar reminder",
			url: `${(device.clientRef || "").replace(/\/$/, "")}${reminder.url}`,
		},
	};
}

async function sendFcm(config: FcmConfig, device: typeof pushDevices.$inferSelect, message: FcmMessage): Promise<"sent" | "gone" | "failed"> {
	const accessToken = await fcmAccessToken(config);
	const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`, {
		method: "POST",
		headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
		body: JSON.stringify({ message: {
			token: device.token,
			data: message.data,
			android: { priority: "HIGH", ttl: `${message.ttlSeconds}s` },
		} }),
	});
	if (response.ok) return "sent";
	const body = await response.json().catch(() => ({})) as { error?: { details?: Array<{ errorCode?: string }> } };
	const codes = body.error?.details?.map((item) => item.errorCode) ?? [];
	if (codes.includes("UNREGISTERED") || response.status === 404) return "gone";
	console.warn(`FCM push failed (${response.status})`);
	return "failed";
}

export type PushRegistration = {
	platform: "apns" | "fcm";
	sessionId?: string | null;
	token: string;
	environment: "production" | "sandbox";
	topic: string;
	publicKey: string | null;
	previews: boolean;
	/** The app's id for the account, echoed back in pushes. */
	clientRef?: string | null;
};

/** Registers a device token for the user (and key) that authenticated; other accounts on the same device keep theirs. */
export async function registerPushDevice(env: CloudflareEnv, userId: string, apiKeyId: string, registration: PushRegistration): Promise<void> {
	const now = new Date();
	// One registration per device key: a token (or relay handle) replaces the one it superseded.
	await getDb(env).delete(pushDevices).where(and(eq(pushDevices.apiKeyId, apiKeyId), ne(pushDevices.token, registration.token)));
	await getDb(env)
		.insert(pushDevices)
		.values({ id: newId("pdev"), userId, apiKeyId, sessionId: registration.sessionId ?? null, ...registration, createdAt: now, updatedAt: now })
		.onConflictDoUpdate({
			target: [pushDevices.platform, pushDevices.token, pushDevices.userId],
			set: { apiKeyId, sessionId: registration.sessionId ?? null, clientRef: registration.clientRef ?? null, environment: registration.environment, topic: registration.topic, publicKey: registration.publicKey, previews: registration.previews, updatedAt: now },
		});
}

export async function unregisterPushDevice(env: CloudflareEnv, apiKeyId: string): Promise<void> {
	await getDb(env).delete(pushDevices).where(eq(pushDevices.apiKeyId, apiKeyId));
}

export async function unregisterFcmDevice(env: CloudflareEnv, userId: string, sessionId: string): Promise<void> {
	const db = getDb(env);
	const rows = await db.select({ apiKeyId: pushDevices.apiKeyId }).from(pushDevices)
		.where(and(eq(pushDevices.userId, userId), eq(pushDevices.sessionId, sessionId), eq(pushDevices.platform, "fcm")));
	if (rows.length) await db.delete(apiKeys).where(inArray(apiKeys.id, rows.map((row) => row.apiKeyId)));
}

/** The APNs JSON for one device: encrypted preview, or content-free when previews are off. */
export async function buildApnsPayload(device: { publicKey: string | null; previews: boolean }, accountId: string, message: NewMessageNotification) {
	const base = { v: 1, accountId, mailboxId: message.mailboxId };
	if (!device.previews || !device.publicKey) {
		return { aps: { alert: { title: "MailOS", body: "New message" }, "mutable-content": 1, "content-available": 1, sound: "default", "thread-id": message.mailboxId }, mf: base };
	}
	const preview = new TextEncoder().encode(
		JSON.stringify({ from: message.from, fromName: message.fromName, subject: message.subject, messageId: message.messageId }),
	);
	return {
		// Shown only if the extension cannot decrypt in time.
		aps: { alert: { title: "MailOS", body: "New message" }, "mutable-content": 1, "content-available": 1, sound: "default", "thread-id": message.mailboxId },
		mf: { ...base, enc: await encryptPreview(device.publicKey, preview) },
	};
}

/**
 * The APNs JSON for a calendar reminder. The preview uses the fields of a mail preview, so apps that already
 * decrypt those show the event name and time; without previews, or without decryption, the text stays general.
 */
export async function buildApnsReminderPayload(device: { publicKey: string | null; previews: boolean }, accountId: string, reminder: CalendarReminderNotification) {
	const aps = { alert: { title: "MailOS", body: "Calendar reminder" }, "mutable-content": 1, sound: "default", "thread-id": "calendar" };
	const base = { v: 1, accountId, kind: "calendar_reminder", mailboxId: "", url: reminder.url };
	if (!device.previews || !device.publicKey) return { aps, mf: base };
	const preview = new TextEncoder().encode(JSON.stringify({ from: reminder.title, fromName: reminder.title, subject: reminder.summary, messageId: "" }));
	return { aps, mf: { ...base, enc: await encryptPreview(device.publicKey, preview) } };
}

/** What to send for each platform; `collapseId` replaces an earlier notification about the same thing. */
type NativeContent = {
	collapseId: string;
	fcm: (device: typeof pushDevices.$inferSelect) => FcmMessage;
	apns: (device: typeof pushDevices.$inferSelect) => Promise<unknown>;
};

/** Sends a new-message push to every registered device of `userIds`. Expired tokens are dropped. */
export async function sendNativePush(env: CloudflareEnv, userIds: string[], message: NewMessageNotification): Promise<void> {
	await sendToDevices(env, userIds, {
		collapseId: message.messageId.slice(0, 64),
		fcm: (device) => fcmMailMessage(device, message),
		apns: (device) => buildApnsPayload(device, device.clientRef ?? device.userId, message),
	});
}

export async function sendNativeReminder(env: CloudflareEnv, userId: string, reminder: CalendarReminderNotification): Promise<void> {
	await sendToDevices(env, [userId], {
		collapseId: reminder.eventId.slice(-64),
		fcm: (device) => fcmReminderMessage(device, reminder),
		apns: (device) => buildApnsReminderPayload(device, device.clientRef ?? device.userId, reminder),
	});
}

async function sendToDevices(env: CloudflareEnv, userIds: string[], content: NativeContent): Promise<void> {
	if (userIds.length === 0) return;
	const db = getDb(env);
	const devices = await db.select().from(pushDevices).where(inArray(pushDevices.userId, userIds));
	if (devices.length === 0) {
		console.info(`Native push: no registered devices for ${userIds.length} user(s)`);
		return;
	}
	const config = apnsConfig(env);
	const firebase = fcmConfig(env);
	const relay = relayBaseUrl(env);
	let apnsToken: string | null = null;
	if (config && devices.some((device) => !isRelayHandle(device.token))) {
		try {
			apnsToken = await providerToken(config);
		} catch (error) {
			console.error("Native push: the APNs key could not be read. Check APNS_PRIVATE_KEY is the full .p8 contents.", error);
		}
	}
	const stale: string[] = [];
	const results = await Promise.allSettled(
		devices.map(async (device) => {
			if (device.platform === "fcm") {
				if (!firebase) {
					console.warn("FCM push skipped: FCM_SERVICE_ACCOUNT_JSON is not configured");
					return;
				}
				const result = await sendFcm(firebase, device, content.fcm(device));
				if (result === "gone") stale.push(device.id);
				else if (result === "sent") console.info("FCM push sent");
				return;
			}
			const payload = await content.apns(device);
			const collapseId = content.collapseId;
			if (isRelayHandle(device.token)) {
				if (!relay) {
					console.warn("Native push skipped: a device registered through a push relay but APNS_RELAY_URL is not set");
					return;
				}
				const result = await sendViaRelay(relay, device.token, payload, collapseId);
				if (result.kind === "sent") console.info(`Push sent through the relay (${device.environment}, topic ${device.topic})`);
				else if (result.kind === "gone") {
					console.warn(`Relay dropped a device (${result.status}, ${device.environment}, topic ${device.topic})`);
					stale.push(device.id);
				} else console.warn(`Relay push ${result.kind} (${result.status}${result.kind === "failed" ? ` ${result.error}` : ""})`);
				return;
			}
			if (!config) {
				console.warn("Native push skipped: no APNS_KEY_ID, APNS_TEAM_ID and APNS_PRIVATE_KEY for a directly registered device");
				return;
			}
			if (!apnsToken) return;
			const host = device.environment === "sandbox" ? "api.sandbox.push.apple.com" : "api.push.apple.com";
			const response = await fetch(`https://${host}/3/device/${device.token}`, {
				method: "POST",
				headers: {
					authorization: `bearer ${apnsToken}`,
					"apns-topic": device.topic,
					"apns-push-type": "alert",
					"apns-priority": "10",
					"apns-collapse-id": collapseId,
					"content-type": "application/json",
				},
				body: JSON.stringify(payload),
			});
			if (response.ok) {
				console.info(`APNs push sent (${device.environment}, topic ${device.topic})`);
				return;
			}
			const reason = ((await response.json().catch(() => ({}))) as { reason?: string }).reason;
			if (response.status === 410 || reason === "BadDeviceToken" || reason === "Unregistered" || reason === "DeviceTokenNotForTopic") {
				console.warn(`APNs dropped a device (${response.status} ${reason ?? ""}, ${device.environment}, topic ${device.topic})`);
				stale.push(device.id);
			} else {
				console.warn(`APNs push failed (${response.status} ${reason ?? ""})`);
			}
		}),
	);
	for (const result of results) {
		if (result.status === "rejected") console.error("Native push errored", result.reason);
	}
	if (stale.length) await db.delete(pushDevices).where(inArray(pushDevices.id, stale));
}
