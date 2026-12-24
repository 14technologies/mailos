import { contactAvatarKeyFor } from "./avatar";
import { avatarPreviewKeyFor } from "@/lib/avatar-images";

const MAX_GRAVATAR_SIZE = 2 * 1024 * 1024;
const ALLOWED_GRAVATAR_TYPES = new Set([
	"image/gif",
	"image/jpeg",
	"image/png",
	"image/webp",
]);

/**
 * The person's public Gravatar, fetched by the server and passed on, so the reader's browser never
 * contacts Gravatar itself. Gravatar only sees the SHA-256 of the address. 404 when there is none.
 */
export async function getGravatarResponse(email: string): Promise<Response> {
	const missing = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, max-age=86400" } });
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.trim().toLowerCase()));
	const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
	let response: Response;
	try {
		response = await fetch(`https://gravatar.com/avatar/${hash}?s=160&d=404&r=g`, { signal: AbortSignal.timeout(5000) });
		if (response.status === 404) return missing();
		const contentType = response.headers.get("Content-Type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
		if (response.ok && ALLOWED_GRAVATAR_TYPES.has(contentType)) {
			const image = await response.arrayBuffer();
			if (image.byteLength <= MAX_GRAVATAR_SIZE) {
				return new Response(image, {
					headers: {
						"Content-Type": contentType,
						"X-Content-Type-Options": "nosniff",
						"Content-Security-Policy": "default-src 'none'; sandbox",
						"Cache-Control": "private, max-age=86400",
						Vary: "Cookie, Authorization",
					},
				});
			}
		}
	} catch {
		// Gravatar is slow or down: show the initial now and try again soon.
	}
	return new Response("Not found", { status: 404, headers: { "Cache-Control": "private, max-age=300" } });
}

export async function importGravatarAvatar(
	env: CloudflareEnv,
	userId: string,
	email: string,
): Promise<string | null> {
	try {
		const normalizedEmail = email.trim().toLowerCase();
		const digest = await crypto.subtle.digest(
			"SHA-256",
			new TextEncoder().encode(normalizedEmail),
		);
		const hash = Array.from(
			new Uint8Array(digest),
			(byte) => byte.toString(16).padStart(2, "0"),
		).join("");
		const response = await fetch(
			`https://gravatar.com/avatar/${hash}?d=404&r=g&s=256`,
		);
		if (!response.ok) return null;

		const contentType = response.headers.get("Content-Type")?.split(";", 1)[0]?.trim().toLowerCase();
		const declaredSize = Number(response.headers.get("Content-Length") ?? 0);
		if (!contentType || !ALLOWED_GRAVATAR_TYPES.has(contentType)) return null;
		if (declaredSize > MAX_GRAVATAR_SIZE) return null;

		const image = await response.arrayBuffer();
		if (image.byteLength > MAX_GRAVATAR_SIZE) return null;

		const key = contactAvatarKeyFor(userId, normalizedEmail);
		await env.BUCKET.put(key, image, { httpMetadata: { contentType } });
		try {
			const previewResponse = await fetch(`https://gravatar.com/avatar/${hash}?d=404&r=g&s=16`);
			if (previewResponse.ok) {
				const previewType = previewResponse.headers.get("Content-Type")?.split(";", 1)[0]?.trim().toLowerCase();
				const preview = await previewResponse.arrayBuffer();
				if (previewType && ALLOWED_GRAVATAR_TYPES.has(previewType) && preview.byteLength <= 32 * 1024) {
					await env.BUCKET.put(avatarPreviewKeyFor(key), preview, { httpMetadata: { contentType: previewType } });
				}
			}
		} catch {
			// The full avatar is still available if the preview request fails.
		}
		return key;
	} catch {
		return null;
	}
}
