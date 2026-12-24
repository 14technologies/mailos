import { isStoredCloudflareToken } from "@/lib/setup/stored-cloudflare-token";

const OBJECT_KEY = "config/signing-secret";
const ENCRYPTION_OBJECT_KEY = "config/encryption-secret";

function hex(bytes: Uint8Array): string {
	return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function readOrCreateSecret(env: CloudflareEnv, objectKey: string): Promise<string> {
	const existing = await env.BUCKET.get(objectKey);
	if (existing) return (await existing.text()).trim();
	const generated = hex(crypto.getRandomValues(new Uint8Array(32)));
	await env.BUCKET.put(objectKey, generated);
	// Two first requests can race; whichever object won is the secret both must use.
	const stored = await env.BUCKET.get(objectKey);
	return stored ? (await stored.text()).trim() : generated;
}

/**
 * A secret only this installation knows, for signing short-lived tokens. Deployment secrets are
 * preferred; otherwise one is generated once and kept in the bucket, so no setup is required.
 */
export async function getServerSecret(env: CloudflareEnv): Promise<string> {
	// A token pasted in the app can be replaced at any time, so it must not become the signing secret.
	const configured = (isStoredCloudflareToken(env) ? undefined : env.CF_TOKEN) || env.CF_API_KEY || env.INBOUND_WEBHOOK_SECRET;
	if (configured) return configured;
	return readOrCreateSecret(env, OBJECT_KEY);
}

/**
 * The secret stored values are encrypted with. It is always the generated one in the bucket: a deployment
 * secret can be rotated, which would make everything encrypted with it unreadable. Database backups do not hold it.
 */
export async function getEncryptionSecret(env: CloudflareEnv): Promise<string> {
	return readOrCreateSecret(env, ENCRYPTION_OBJECT_KEY);
}
