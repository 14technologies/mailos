// Small crypto and encoding helpers for the MCP gateway (Web Crypto only, so they run in Workers and Node).

export function bytesToBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlToBytes(text: string): Uint8Array<ArrayBuffer> {
	const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
	const binary = atob(padded);
	const bytes = new Uint8Array(new ArrayBuffer(binary.length));
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

export function randomToken(bytes = 32): string {
	return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256Base64Url(text: string): Promise<string> {
	return bytesToBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

/** PKCE S256 check: the challenge must be the SHA-256 of the verifier. */
export async function pkceMatches(verifier: string, challenge: string): Promise<boolean> {
	if (verifier.length < 43 || verifier.length > 128 || !/^[A-Za-z0-9._~-]+$/.test(verifier)) return false;
	return (await sha256Base64Url(verifier)) === challenge;
}

async function aesKey(secret: string): Promise<CryptoKey> {
	const raw = base64UrlToBytes(secret.trim().replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
	if (raw.length !== 32) throw new Error("GATEWAY_ENC_KEY must be 32 bytes, base64 encoded.");
	return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** Encrypts a secret (a person's MailOS access token) before it is stored. Output is iv.ciphertext, base64url. */
export async function encryptSecret(secret: string, plaintext: string): Promise<string> {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret), new TextEncoder().encode(plaintext)));
	return `${bytesToBase64Url(iv)}.${bytesToBase64Url(cipher)}`;
}

export async function decryptSecret(secret: string, stored: string): Promise<string | null> {
	const [iv, cipher] = stored.split(".");
	if (!iv || !cipher) return null;
	try {
		const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: base64UrlToBytes(iv) }, await aesKey(secret), base64UrlToBytes(cipher));
		return new TextDecoder().decode(plain);
	} catch {
		return null;
	}
}

export function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string);
}

/** Redirect URIs an AI app may use: https anywhere, http only on this computer, or an app's own scheme. */
export function isAllowedRedirectUri(value: string): boolean {
	let url: URL;
	try { url = new URL(value); } catch { return false; }
	if (url.hash) return false;
	const scheme = url.protocol.slice(0, -1).toLowerCase();
	if (scheme === "https") return true;
	if (scheme === "http") return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if (["javascript", "data", "file", "blob", "vbscript", "about", "ftp", "ws", "wss"].includes(scheme)) return false;
	return /^[a-z][a-z0-9+.-]{2,}$/.test(scheme);
}
