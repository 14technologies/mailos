import { asc } from "drizzle-orm";
import { getDb } from "@/db";
import { domains } from "@/db/schema";
import { getObjectStorageConfig } from "@/lib/storage/b2-config";

/**
 * The key pair that identifies this server to the browsers' push services (VAPID). Browsers tie each
 * subscription to the public key, so one installation must keep one pair for good.
 *
 * VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY set on the deployment always win. Without them a pair is made
 * on first use and kept in the installation's private bucket next to the signing secret, so push works
 * without any setup step.
 */
export type VapidConfig = {
	publicKey: string;
	privateKey: string;
	subject: string;
};

type VapidKeyPair = Pick<VapidConfig, "publicKey" | "privateKey">;

export const STORED_VAPID_KEYS_KEY = "config/web-push-keys";

const REFRESH_MS = 5 * 60_000;
const READ_ATTEMPTS = 3;
const READ_RETRY_MS = 200;
/** Long enough for a server that started at the same moment to finish its own write. */
const SETTLE_MS = 1_500;
const PROJECT_URL = "https://mail.14technologies.com";

let cached: { config: VapidConfig; at: number } | null = null;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function decodedLength(value: string): number {
	try {
		return atob(value.replace(/-/g, "+").replace(/_/g, "/")).length;
	} catch {
		return 0;
	}
}

function validPair(publicKey: unknown, privateKey: unknown): VapidKeyPair | null {
	if (typeof publicKey !== "string" || typeof privateKey !== "string") return null;
	const pair = { publicKey: publicKey.trim().replace(/=+$/, ""), privateKey: privateKey.trim().replace(/=+$/, "") };
	// An uncompressed P-256 point starts with 0x04, which is "B" in base64.
	return decodedLength(pair.publicKey) === 65 && pair.publicKey.startsWith("B") && decodedLength(pair.privateKey) === 32 ? pair : null;
}

function validSubject(value: string | undefined): string | null {
	try {
		const url = new URL(value?.trim() ?? "");
		return url.protocol === "mailto:" || url.protocol === "https:" ? value!.trim() : null;
	} catch {
		return null;
	}
}

function parsePair(text: string): VapidKeyPair | null {
	try {
		const stored = JSON.parse(text) as Partial<VapidKeyPair> | null;
		return validPair(stored?.publicKey, stored?.privateKey);
	} catch {
		return null;
	}
}

/** Who the push services may contact about this server. Apple refuses pushes without a real address. */
async function contactSubject(env: CloudflareEnv): Promise<string> {
	const configured = validSubject(env.VAPID_SUBJECT);
	if (configured) return configured;
	const appUrl = validSubject(env.APP_URL);
	if (appUrl && !/^https:\/\/(localhost|[\d.]+|\[)/i.test(appUrl)) return new URL(appUrl).origin;
	const [domain] = await getDb(env).select({ hostname: domains.hostname }).from(domains).orderBy(asc(domains.createdAt)).limit(1).catch(() => []);
	return domain ? `mailto:postmaster@${domain.hostname}` : PROJECT_URL;
}

async function readStoredPair(env: CloudflareEnv): Promise<{ exists: boolean; pair: VapidKeyPair | null }> {
	for (let attempt = 1; ; attempt += 1) {
		const object = await env.BUCKET.get(STORED_VAPID_KEYS_KEY);
		if (!object) return { exists: false, pair: null };
		// A download that breaks off throws here: only a file that was really read may be judged unusable and replaced.
		const pair = parsePair(await object.text());
		// A file another server is still writing can be read half finished.
		if (pair || attempt === READ_ATTEMPTS) return { exists: true, pair };
		await wait(READ_RETRY_MS);
	}
}

async function generatePair(): Promise<VapidKeyPair> {
	const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
	const raw = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey) as ArrayBuffer);
	const jwk = await crypto.subtle.exportKey("jwk", keys.privateKey) as JsonWebKey;
	return {
		publicKey: btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
		privateKey: jwk.d!,
	};
}

/** The pair in the bucket, made now when there is none. */
async function storedPair(env: CloudflareEnv): Promise<VapidKeyPair | null> {
	const found = await readStoredPair(env);
	if (found.pair) return found.pair;
	const value = JSON.stringify(await generatePair());
	const options = { httpMetadata: { contentType: "application/json" } };
	// Two servers can get here at once: the write only succeeds for the first, and both then read what is stored.
	if (found.exists) await env.BUCKET.put(STORED_VAPID_KEYS_KEY, value, options);
	else await env.BUCKET.put(STORED_VAPID_KEYS_KEY, value, { ...options, onlyIf: new Headers({ "If-None-Match": "*" }) });
	// Backblaze has no create-only write, so there the last writer wins; wait until that is settled.
	if (getObjectStorageConfig(env)?.provider === "backblaze") await wait(SETTLE_MS);
	return (await readStoredPair(env)).pair;
}

/** The keys to sign pushes with, or null only when the storage cannot be reached. Never throws. */
export async function getVapidConfig(env: CloudflareEnv): Promise<VapidConfig | null> {
	const configured = validPair(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
	const now = Date.now();
	if (cached && now - cached.at < REFRESH_MS && (!configured || configured.publicKey === cached.config.publicKey)) return cached.config;
	try {
		if (!configured && (env.VAPID_PUBLIC_KEY?.trim() || env.VAPID_PRIVATE_KEY?.trim())) {
			console.warn("VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not a valid pair; using the keys MailOS made itself");
		}
		const pair = configured ?? await storedPair(env);
		if (!pair) return null;
		cached = { config: { ...pair, subject: await contactSubject(env) }, at: now };
		return cached.config;
	} catch (error) {
		console.error("Web Push keys could not be loaded", error);
		return configured ? null : cached?.config ?? null;
	}
}
