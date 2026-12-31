import type { SendingProvider } from "./outbound-provider-types";

export const CLOUD_ATTACHMENT_THRESHOLD_BYTES = 3_000_000;
export const GENERAL_MESSAGE_LIMIT_BYTES = 5 * 1024 * 1024;
export const MIME_SAFETY_MARGIN_BYTES = 256 * 1024;

type MessageBudget = { subject: string; html?: string; text?: string; headers: Record<string, string> };

/** Shared estimate for the composer and Cloudflare's server-side download-link preparation. */
export function planCloudAttachmentDelivery(
	sizes: readonly number[],
	message: MessageBudget,
	threshold = CLOUD_ATTACHMENT_THRESHOLD_BYTES,
) {
	let estimatedSize = new TextEncoder().encode(message.subject + (message.html ?? "") + (message.text ?? "") + JSON.stringify(message.headers)).byteLength + 8192;
	const direct = sizes.map((size) => {
		const encodedSize = Math.ceil(size / 3) * 4 + 2048;
		if (size > threshold || estimatedSize + encodedSize > GENERAL_MESSAGE_LIMIT_BYTES - MIME_SAFETY_MARGIN_BYTES) return false;
		estimatedSize += encodedSize;
		return true;
	});
	return { direct, estimatedSize };
}

/** Advisory only: the server checks the actual message including branding and other additions. */
export function getCloudAttachmentWarning(
	provider: SendingProvider | undefined,
	sizes: readonly number[],
	message: MessageBudget,
	threshold = CLOUD_ATTACHMENT_THRESHOLD_BYTES,
): "will" | "may" | null {
	if (provider !== undefined && provider !== "cloudflare") return null;
	if (!sizes.length) return null;
	if (planCloudAttachmentDelivery(sizes, message, threshold).direct.every(Boolean)) return null;
	return provider === "cloudflare" && sizes.some((size) => size > threshold) ? "will" : "may";
}
