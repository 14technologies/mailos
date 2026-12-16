import type { OutboundProviderMessage } from "@/lib/email/outbound-provider-types";
import { getEmailAddress, parseEmailAddressParts } from "@/lib/email/address";

/**
 * Senders for the free plans MailOS can overflow to once the domain's own provider reaches its
 * daily limit: Mailjet (Send API v3.1), Brevo (transactional API v3), SMTP2GO (API v3),
 * Mailtrap (Email Sending API), Mailgun (Messages API v3) and Maileroo (Email API v2).
 */

export const OVERFLOW_PROVIDER_IDS = ["mailjet", "brevo", "smtp2go", "mailtrap", "mailgun", "maileroo"] as const;
export type OverflowProviderId = (typeof OVERFLOW_PROVIDER_IDS)[number];
export type MailgunRegion = "us" | "eu";

/** Mailgun keeps each domain in one region; its API lives on a different host for each. */
export function mailgunBase(region: MailgunRegion | undefined): string {
	return region === "eu" ? "https://api.eu.mailgun.net" : "https://api.mailgun.net";
}

/** Mailtrap's edge turns away requests that do not name a client. */
export const MAILTRAP_USER_AGENT = "MailOS (+https://mail.14technologies.com)";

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

/* ------------------------------- SMTP2GO --------------------------------- */

/** Headers SMTP2GO refuses in custom_headers; it builds the MIME structure itself. */
const SMTP2GO_REFUSED = new Set(["content-type", "content-transfer-encoding", "mime-version", "from", "to", "cc", "bcc", "subject"]);

export function smtp2goPayload(message: OutboundProviderMessage) {
	const attachments = message.attachments ?? [];
	const inline = attachments.filter((a) => a.disposition === "inline" && a.contentId);
	const regular = attachments.filter((a) => !inline.includes(a));
	const headers = Object.entries(message.headers ?? {}).filter(([name]) => !SMTP2GO_REFUSED.has(name.toLowerCase()));
	return {
		sender: message.from,
		to: message.to,
		...(message.cc?.length ? { cc: message.cc } : {}),
		...(message.bcc?.length ? { bcc: message.bcc } : {}),
		subject: message.subject,
		...(message.text ? { text_body: message.text } : {}),
		...(message.html ? { html_body: message.html } : {}),
		...(headers.length ? { custom_headers: headers.map(([header, value]) => ({ header, value })) } : {}),
		...(regular.length ? { attachments: regular.map((a) => ({ filename: a.filename, fileblob: base64FromBuffer(a.content), mimetype: a.type })) } : {}),
		// SMTP2GO uses the file name as the cid, so inline images are named after their Content-ID.
		...(inline.length ? { inlines: inline.map((a) => ({ filename: String(a.contentId).replace(/[<>]/g, ""), fileblob: base64FromBuffer(a.content), mimetype: a.type })) } : {}),
	};
}

export async function sendWithSmtp2go(apiKey: string, message: OutboundProviderMessage, messageId: string): Promise<{ messageId: string }> {
	const payload = smtp2goPayload(message);
	const response = await fetch("https://api.smtp2go.com/v3/email/send", {
		method: "POST",
		headers: { "X-Smtp2go-Api-Key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
		body: JSON.stringify(payload),
	});
	const body = (await response.json().catch(() => null)) as { data?: { succeeded?: number; failed?: number; failures?: unknown[]; email_id?: string; error?: string; error_code?: string } } | null;
	// SMTP2GO answers 200 even when a recipient failed, so the counts decide.
	if (response.ok && (body?.data?.succeeded ?? 0) > 0 && !body?.data?.failed) return { messageId };
	const detail = [body?.data?.error_code, body?.data?.error].filter(Boolean).join(": ")
		|| (body?.data?.failures?.length ? JSON.stringify(body.data.failures).slice(0, 300) : `request failed (${response.status})`);
	if (looksLikeQuotaError(response.status, detail)) throw new ProviderQuotaError(`SMTP2GO: ${detail}`);
	throw new Error(`SMTP2GO: ${detail}`);
}

/* ------------------------------- Mailtrap --------------------------------- */

export function mailtrapPayload(message: OutboundProviderMessage) {
	const person = (value: string) => {
		const { email, name } = splitAddress(value);
		return name ? { email, name } : { email };
	};
	const headers = Object.fromEntries(Object.entries(message.headers ?? {}).filter(([name]) => !["from", "to", "cc", "bcc", "subject", "content-type", "mime-version"].includes(name.toLowerCase())));
	return {
		from: person(message.from),
		to: message.to.map(person),
		...(message.cc?.length ? { cc: message.cc.map(person) } : {}),
		...(message.bcc?.length ? { bcc: message.bcc.map(person) } : {}),
		subject: message.subject,
		...(message.text || !message.html ? { text: message.text || " " } : {}),
		...(message.html ? { html: message.html } : {}),
		...(Object.keys(headers).length ? { headers } : {}),
		...(message.attachments?.length ? {
			attachments: message.attachments.map((a) => ({
				content: base64FromBuffer(a.content),
				filename: a.filename,
				type: a.type,
				disposition: a.disposition === "inline" && a.contentId ? "inline" : "attachment",
				...(a.disposition === "inline" && a.contentId ? { content_id: String(a.contentId).replace(/[<>]/g, "") } : {}),
			})),
		} : {}),
	};
}

export async function sendWithMailtrap(apiKey: string, message: OutboundProviderMessage, messageId: string): Promise<{ messageId: string }> {
	const response = await fetch("https://send.api.mailtrap.io/api/send", {
		method: "POST",
		headers: { "Api-Token": apiKey, "Content-Type": "application/json", Accept: "application/json", "User-Agent": MAILTRAP_USER_AGENT },
		body: JSON.stringify(mailtrapPayload(message)),
	});
	const body = (await response.json().catch(() => null)) as { success?: boolean; errors?: string[] | string; error?: string } | null;
	if (response.ok && body?.success !== false) return { messageId };
	const detail = (Array.isArray(body?.errors) ? body.errors.join("; ") : body?.errors) || body?.error || `request failed (${response.status})`;
	if (looksLikeQuotaError(response.status, detail)) throw new ProviderQuotaError(`Mailtrap: ${detail}`);
	throw new Error(`Mailtrap: ${detail}`);
}

/* -------------------------------- Mailgun --------------------------------- */

/** Mailgun takes form fields; custom headers go as h:Name, inline images as inline parts named after their Content-ID. */
export function mailgunForm(message: OutboundProviderMessage): FormData {
	const form = new FormData();
	form.append("from", message.from);
	for (const value of message.to) form.append("to", value);
	for (const value of message.cc ?? []) form.append("cc", value);
	for (const value of message.bcc ?? []) form.append("bcc", value);
	form.append("subject", message.subject);
	if (message.text || !message.html) form.append("text", message.text || " ");
	if (message.html) form.append("html", message.html);
	for (const [name, value] of Object.entries(message.headers ?? {})) {
		if (["from", "to", "cc", "bcc", "subject", "content-type", "mime-version"].includes(name.toLowerCase())) continue;
		form.append(`h:${name}`, value);
	}
	for (const a of message.attachments ?? []) {
		const inline = a.disposition === "inline" && a.contentId;
		const name = inline ? String(a.contentId).replace(/[<>]/g, "") : a.filename;
		form.append(inline ? "inline" : "attachment", new Blob([a.content], { type: a.type }), name);
	}
	return form;
}

export async function sendWithMailgun(apiKey: string, region: MailgunRegion | undefined, message: OutboundProviderMessage, messageId: string): Promise<{ messageId: string }> {
	const domain = getEmailAddress(message.from).split("@")[1] ?? "";
	const response = await fetch(`${mailgunBase(region)}/v3/${encodeURIComponent(domain)}/messages`, {
		method: "POST",
		headers: { Authorization: `Basic ${btoa(`api:${apiKey}`)}` },
		body: mailgunForm(message),
	});
	const body = (await response.json().catch(() => null)) as { id?: string; message?: string } | null;
	if (response.ok) return { messageId };
	const detail = body?.message || `request failed (${response.status})`;
	if (looksLikeQuotaError(response.status, detail)) throw new ProviderQuotaError(`Mailgun: ${detail}`);
	throw new Error(`Mailgun: ${detail}`);
}

/* -------------------------------- Maileroo -------------------------------- */

export function mailerooPayload(message: OutboundProviderMessage) {
	const person = (value: string) => {
		const { email, name } = splitAddress(value);
		return name ? { address: email, display_name: name } : { address: email };
	};
	const headers = Object.fromEntries(Object.entries(message.headers ?? {}).filter(([name]) => !["from", "to", "cc", "bcc", "subject", "content-type", "mime-version"].includes(name.toLowerCase())));
	return {
		from: person(message.from),
		to: message.to.map(person),
		...(message.cc?.length ? { cc: message.cc.map(person) } : {}),
		...(message.bcc?.length ? { bcc: message.bcc.map(person) } : {}),
		subject: message.subject.slice(0, 255),
		...(message.html ? { html: message.html } : {}),
		...(message.text || !message.html ? { plain: message.text || " " } : {}),
		...(Object.keys(headers).length ? { headers } : {}),
		...(message.attachments?.length ? {
			attachments: message.attachments.map((a) => {
				const inline = a.disposition === "inline" && !!a.contentId;
				return { file_name: inline ? String(a.contentId).replace(/[<>]/g, "") : a.filename, content_type: a.type, content: base64FromBuffer(a.content), inline };
			}),
		} : {}),
	};
}

export async function sendWithMaileroo(apiKey: string, message: OutboundProviderMessage, messageId: string): Promise<{ messageId: string }> {
	const response = await fetch("https://smtp.maileroo.com/api/v2/emails", {
		method: "POST",
		headers: { "X-Api-Key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
		body: JSON.stringify(mailerooPayload(message)),
	});
	const body = (await response.json().catch(() => null)) as { success?: boolean; message?: string } | null;
	if (response.ok && body?.success !== false) return { messageId };
	const detail = body?.message || `request failed (${response.status})`;
	if (looksLikeQuotaError(response.status, detail)) throw new ProviderQuotaError(`Maileroo: ${detail}`);
	throw new Error(`Maileroo: ${detail}`);
}

/* ------------------------------- Key checks ------------------------------- */

/** 401/403 means the key is wrong; any other answer means the key was accepted. */
function judge(response: Response, acceptedStatuses: number[] = []): boolean | null {
	if (response.ok || acceptedStatuses.includes(response.status)) return true;
	if (response.status === 401 || response.status === 403) return false;
	return null;
}

/** Checks a key against the provider. Returns null when the provider could not be reached. */
export async function checkOverflowKey(provider: OverflowProviderId, keys: { apiKey: string; secretKey?: string }): Promise<boolean | null> {
	try {
		switch (provider) {
			case "mailjet":
				return judge(await fetch("https://api.mailjet.com/v3/REST/user", { headers: { Authorization: `Basic ${btoa(`${keys.apiKey}:${keys.secretKey ?? ""}`)}` } }));
			case "brevo":
				return judge(await fetch("https://api.brevo.com/v3/account", { headers: { "api-key": keys.apiKey, Accept: "application/json" } }));
			case "smtp2go":
				// Every key may read its own key list; a missing permission (400) still proves the key is real.
				return judge(await fetch("https://api.smtp2go.com/v3/api_keys/view", { method: "POST", headers: { "X-Smtp2go-Api-Key": keys.apiKey, "Content-Type": "application/json" }, body: "{}" }), [400]);
			case "mailtrap":
				return judge(await fetch("https://mailtrap.io/api/accounts", { headers: { "Api-Token": keys.apiKey, Accept: "application/json", "User-Agent": MAILTRAP_USER_AGENT } }));
			case "mailgun": {
				const auth = { Authorization: `Basic ${btoa(`api:${keys.apiKey}`)}` };
				const us = judge(await fetch(`${mailgunBase("us")}/v4/domains?limit=1`, { headers: auth }));
				return us === false ? judge(await fetch(`${mailgunBase("eu")}/v4/domains?limit=1`, { headers: auth })) : us;
			}
			case "maileroo":
				// A sending key has no account endpoint: an empty email is refused as incomplete (400/422) only when the key is good.
				return judge(await fetch("https://smtp.maileroo.com/api/v2/emails", { method: "POST", headers: { "X-Api-Key": keys.apiKey, "Content-Type": "application/json" }, body: "{}" }), [400, 422]);
		}
	} catch {
		return null;
	}
}
