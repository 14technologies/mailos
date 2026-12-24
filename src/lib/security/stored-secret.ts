import { getEncryptionSecret } from "./server-secret";

function toBase64(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes));
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
	const binary = atob(value);
	const bytes = new Uint8Array(new ArrayBuffer(binary.length));
	for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
	return bytes;
}

async function encryptionKey(env: CloudflareEnv, purpose: string): Promise<CryptoKey> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${purpose}\n${await getEncryptionSecret(env)}`));
	return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** Encrypts a short secret for the database (AES-256-GCM, a fresh IV each time). `purpose` separates the keys of different uses. */
export async function encryptStoredSecret(env: CloudflareEnv, purpose: string, plaintext: string): Promise<string> {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(env, purpose), new TextEncoder().encode(plaintext));
	return `v1.${toBase64(iv)}.${toBase64(new Uint8Array(cipher))}`;
}

/**
 * The stored secret, or null when it was not encrypted here (for example in a database restored on another server).
 * Throws when the encryption secret itself cannot be loaded, so a storage fault is not mistaken for a bad value.
 */
export async function decryptStoredSecret(env: CloudflareEnv, purpose: string, stored: string): Promise<string | null> {
	const [version, iv, cipher] = stored.split(".");
	if (version !== "v1" || !iv || !cipher) return null;
	const key = await encryptionKey(env, purpose);
	try {
		const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv) }, key, fromBase64(cipher));
		return new TextDecoder().decode(plain);
	} catch {
		return null;
	}
}
