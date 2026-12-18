// Checks the 14technologies.com license server's signed reply for a MailOS server. The reply is signed with a
// key only the license server holds, and names the site it was issued for, so a server can only show its own.
import { base64UrlToBytes } from "./util.ts";

/** The store's Ed25519 public key (the same one MailOS installs verify with). It can only verify, never sign. */
export const DEFAULT_LICENSE_PUBLIC_KEY = "ZkYXlff5EQlWk1TB2UTWIkIKuUkWKGFREzPQaRTNF7U=";
const PRODUCTS = new Set(["mailos-pro", "mailos-team"]);

export type LicenseCheck = { ok: true; plan: "pro" | "team"; expires: number | null } | { ok: false; reason: string };

export async function verifyLicenseProof(proof: unknown, host: string, publicKey = DEFAULT_LICENSE_PUBLIC_KEY, now = Date.now()): Promise<LicenseCheck> {
	const body = (proof && typeof proof === "object" ? proof : {}) as { token?: unknown; signature?: unknown };
	if (typeof body.token !== "string" || typeof body.signature !== "string" || body.token.length > 4000) return { ok: false, reason: "no license proof" };
	try {
		const key = await crypto.subtle.importKey("raw", base64UrlToBytes(publicKey), { name: "Ed25519" }, false, ["verify"]);
		const valid = await crypto.subtle.verify({ name: "Ed25519" }, key, base64UrlToBytes(body.signature), new TextEncoder().encode(body.token));
		if (!valid) return { ok: false, reason: "signature does not verify" };
	} catch {
		return { ok: false, reason: "signature does not verify" };
	}
	let token: { site?: unknown; product?: unknown; status?: unknown; expires?: unknown };
	try { token = JSON.parse(body.token); } catch { return { ok: false, reason: "unreadable license" }; }
	if (typeof token.site !== "string" || token.site.toLowerCase() !== host) return { ok: false, reason: "license is for another site" };
	if (typeof token.product !== "string" || !PRODUCTS.has(token.product)) return { ok: false, reason: "not a MailOS Pro or Team license" };
	if (token.status !== "active") return { ok: false, reason: "license is not active" };
	const expires = typeof token.expires === "number" && token.expires > 0 ? token.expires * 1000 : null;
	if (expires !== null && expires <= now) return { ok: false, reason: "license has expired" };
	return { ok: true, plan: token.product === "mailos-team" ? "team" : "pro", expires };
}
