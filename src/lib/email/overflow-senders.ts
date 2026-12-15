import type { OutboundProviderMessage } from "@/lib/email/outbound-provider-types";
import { getEmailAddress, parseEmailAddressParts } from "@/lib/email/address";

/**
 * Senders for the free plans MailOS can overflow to once the domain's own provider reaches its
 * daily limit: Mailjet (Send API v3.1) and Brevo (transactional API v3).
 */

export type OverflowProviderId = "mailjet" | "brevo";

/** A provider said its sending quota (daily or monthly) is used up; the next provider should take the mail. */
export class ProviderQuotaError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ProviderQuotaError";
	}
}

const QUOTA_PATTERN = /quota|daily limit|sending limit|limit (?:has been )?reached|not enough credits|not_enough_credits|insufficient credits/i;

/**
 * Whether a provider error means "nothing more can be sent today" rather than a problem with this
 * message. A bare 429 is a per-second rate limit, not the daily quota, so it needs the wording too.
 */
export function looksLikeQuotaError(status: number, message: string): boolean {
	return status === 402 || QUOTA_PATTERN.test(message);
}

export function base64FromBuffer(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	let binary = "";
	for (let offset = 0; offset < bytes.length; offset += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
	}
	return btoa(binary);
}

/** "Name <a@b.c>" or "a@b.c" → { email, name }. */
export function splitAddress(value: string): { email: string; name?: string } {
	const { address, name } = parseEmailAddressParts(value);
	return name ? { email: address, name } : { email: address };
}

/** Headers Mailjet refuses because it sets them itself (from its Send API v3.1 documentation). */
const MAILJET_RESERVED = new Set([
	"from", "sender", "subject", "to", "cc", "bcc", "return-path", "delivered-to", "dkim-signature", "domainkey-status",
	"received-spf", "authentication-results", "received", "user-agent", "x-mailer", "date", "message-id", "x-csa-complaints",
	"list-id", "x-feedback-id",
]);

export function mailjetHeaders(headers: Record<string, string> | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [name, value] of Object.entries(headers ?? {})) {
		const lower = name.toLowerCase();
		if (MAILJET_RESERVED.has(lower) || lower.startsWith("x-mj-") || lower.startsWith("x-mailjet-")) continue;
		out[name] = value;
	}
	return out;
}

/** Brevo takes custom (X-) headers plus the reply and unsubscribe headers; it sets the standard ones itself. */
const BREVO_PASSED = new Set(["in-reply-to", "references", "list-unsubscribe", "list-unsubscribe-post"]);

export function brevoHeaders(headers: Record<string, string> | undefined, extended = true): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [name, value] of Object.entries(headers ?? {})) {
		const lower = name.toLowerCase();
		if (lower.startsWith("x-") || (extended && BREVO_PASSED.has(lower))) out[name] = value;
	}
	return out;
}

export function mailjetPayload(message: OutboundProviderMessage, messageId: string) {
	const attachments = message.attachments ?? [];
	const regular = attachments.filter((a) => !(a.disposition === "inline" && a.contentId));
	const inline = attachments.filter((a) => a.disposition === "inline" && a.contentId);
	const headers = mailjetHeaders(message.headers);
	return {
		Messages: [{
			From: (({ email, name }) => ({ Email: email, ...(name ? { Name: name } : {}) }))(splitAddress(message.from)),
			To: message.to.map((value) => ({ Email: getEmailAddress(value) })),
			...(message.cc?.length ? { Cc: message.cc.map((value) => ({ Email: getEmailAddress(value) })) } : {}),
			...(message.bcc?.length ? { Bcc: message.bcc.map((value) => ({ Email: getEmailAddress(value) })) } : {}),
			Subject: message.subject,
			...(message.text ? { TextPart: message.text } : {}),
			...(message.html ? { HTMLPart: message.html } : {}),
			// Mailjet sets its own Message-ID; this one lets MailOS match the job and retries.
			CustomID: messageId.replace(/[<>]/g, "").slice(0, 255),
			...(Object.keys(headers).length ? { Headers: headers } : {}),
			...(regular.length ? { Attachments: regular.map((a) => ({ ContentType: a.type, Filename: a.filename, Base64Content: base64FromBuffer(a.content) })) } : {}),
			...(inline.length ? { InlinedAttachments: inline.map((a) => ({ ContentType: a.type, Filename: a.filename, ContentID: String(a.contentId), Base64Content: base64FromBuffer(a.content) })) } : {}),
		}],
	};
}

export function brevoPayload(message: OutboundProviderMessage, extendedHeaders = true) {
	const headers = brevoHeaders(message.headers, extendedHeaders);
	const people = (list: string[] | undefined) => (list ?? []).map((value) => ({ email: getEmailAddress(value) }));
	return {
		sender: splitAddress(message.from),
		to: people(message.to),
		...(message.cc?.length ? { cc: people(message.cc) } : {}),
		...(message.bcc?.length ? { bcc: people(message.bcc) } : {}),
		subject: message.subject,
		...(message.html ? { htmlContent: message.html } : {}),
		// Brevo needs a body; a text-only message goes as text.
		...(message.text || !message.html ? { textContent: message.text || " " } : {}),
		...(Object.keys(headers).length ? { headers } : {}),
		// Brevo's API has no inline (cid:) images, so every file goes as an attachment.
		...(message.attachments?.length ? { attachment: message.attachments.map((a) => ({ name: a.filename, content: base64FromBuffer(a.content) })) } : {}),
	};
}

type MailjetResult = { Status?: string; Errors?: { ErrorMessage?: string; StatusCode?: number; ErrorCode?: string }[] };

export async function sendWithMailjet(
	keys: { apiKey: string; secretKey: string },
	message: OutboundProviderMessage,
	messageId: string,
): Promise<{ messageId: string }> {
	const response = await fetch("https://api.mailjet.com/v3.1/send", {
		method: "POST",
		headers: { Authorization: `Basic ${btoa(`${keys.apiKey}:${keys.secretKey}`)}`, "Content-Type": "application/json" },
		body: JSON.stringify(mailjetPayload(message, messageId)),
	});
	const body = (await response.json().catch(() => null)) as { Messages?: MailjetResult[]; ErrorMessage?: string; ErrorInfo?: string } | null;
	const result = body?.Messages?.[0];
	if (response.ok && result?.Status === "success") return { messageId };
	const detail = result?.Errors?.map((error) => error.ErrorMessage).filter(Boolean).join("; ") || body?.ErrorMessage || `request failed (${response.status})`;
	if (looksLikeQuotaError(response.status, detail)) throw new ProviderQuotaError(`Mailjet: ${detail}`);
	throw new Error(`Mailjet: ${detail}`);
}

export async function sendWithBrevo(apiKey: string, message: OutboundProviderMessage, messageId: string): Promise<{ messageId: string }> {
	const post = (extended: boolean) => fetch("https://api.brevo.com/v3/smtp/email", {
		method: "POST",
		headers: { "api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
		body: JSON.stringify(brevoPayload(message, extended)),
	});
	let response = await post(true);
	let body = (await response.json().catch(() => null)) as { messageId?: string; code?: string; message?: string } | null;
	// Brevo documents only custom headers; if it turns down the reply headers, send without them.
	if (response.status === 400 && /header/i.test(`${body?.code} ${body?.message}`)) {
		response = await post(false);
		body = (await response.json().catch(() => null)) as typeof body;
	}
	if (response.ok) return { messageId: body?.messageId || messageId };
	const detail = [body?.code, body?.message].filter(Boolean).join(": ") || `request failed (${response.status})`;
	if (looksLikeQuotaError(response.status, detail)) throw new ProviderQuotaError(`Brevo: ${detail}`);
	throw new Error(`Brevo: ${detail}`);
}

/** Checks a key against the provider's account endpoint. Returns null when the provider could not be reached. */
export async function checkOverflowKey(provider: OverflowProviderId, keys: { apiKey: string; secretKey?: string }): Promise<boolean | null> {
	try {
		const response = provider === "mailjet"
			? await fetch("https://api.mailjet.com/v3/REST/user", { headers: { Authorization: `Basic ${btoa(`${keys.apiKey}:${keys.secretKey ?? ""}`)}` } })
			: await fetch("https://api.brevo.com/v3/account", { headers: { "api-key": keys.apiKey, Accept: "application/json" } });
		if (response.ok) return true;
		if (response.status === 401 || response.status === 403) return false;
		return null;
	} catch {
		return null;
	}
}
