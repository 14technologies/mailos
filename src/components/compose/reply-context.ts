import type { ThreadMessage } from "@/hooks/types";
import { normalizeMessageId } from "@/lib/email/thread-lookup";
import { htmlToPlainText } from "./rich-text-utils";

/** Who wrote the message being answered, when, and its first words, read from the reply's quoted text. */
export type ReplyContext = { sender: string; when: string; preview: string };

/**
 * A reply's quote starts "On <date>, <sender> wrote:" and then holds the original message.
 * Returns that sender and date plus the original as plain text, so the composer can show
 * what is being answered above the reply. Null when there is no quote.
 */
export function replyContext(quotedHtml: string | null | undefined): ReplyContext | null {
	if (!quotedHtml) return null;
	const lines = htmlToPlainText(quotedHtml)
		.split("\n")
		.map((line) => line.replace(/^\s*>\s?/, "").trimEnd());
	const start = lines.findIndex((line) => line.trim().length > 0);
	if (start < 0) return null;
	const first = lines[start].trim();
	// The date itself has commas ("Tue, Dec 16, 2026, 2:06 AM"), so the sender is what follows the last one.
	const attribution = /^On (.+), ([^,]+?) wrote:$/.exec(first);
	const body = (attribution ? lines.slice(start + 1) : lines.slice(start))
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
	if (!attribution && !body) return null;
	return {
		sender: attribution?.[2].trim() ?? "",
		when: attribution?.[1].trim() ?? "",
		preview: body,
	};
}

/** The message a draft answers: the one its In-Reply-To names, or else the newest received one of the conversation. */
export function answeredMessage(messages: ThreadMessage[], inReplyTo: string | null | undefined): ThreadMessage | null {
	const parent = normalizeMessageId(inReplyTo);
	if (!parent) return null;
	return messages.find((message) => normalizeMessageId(message.providerMessageId) === parent)
		?? messages.filter((message) => message.direction === "inbound").at(-1)
		?? null;
}
