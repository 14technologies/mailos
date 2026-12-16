import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { domains, mailboxes, messages } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth/cookies";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getEnv } from "@/lib/cloudflare";
import { escapeHtml } from "@/lib/campaigns/design";
import { sendEmail } from "@/lib/email/send";
import { getMailboxAccessLevel } from "@/lib/mailboxes/access";
import { getSendErrorStatus } from "@/app/api/send/error-utils";

/**
 * Reply typed straight into a phone notification (Android "Reply" action): goes to the sender in
 * the same conversation, from the mailbox the email arrived in, with the mailbox signature and the
 * original quoted below, exactly like a reply written in MailOS.
 */
const bodySchema = z.object({ text: z.string().trim().min(1).max(20_000) });

function replySubject(subject: string | null) {
	const base = (subject ?? "").trim();
	return /^re:/i.test(base) ? base : `Re: ${base || "(no subject)"}`;
}

function quoteText(text: string) {
	return text.split(/\r?\n/).slice(0, 80).map((line) => `> ${line}`).join("\n");
}

export async function POST(request: Request, { params }: { params: Promise<{ messageId: string }> }) {
	const { messageId } = await params;
	const env = getEnv();
	const user = await getCurrentUser(env, request);
	if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	const parsed = bodySchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: "Write a reply first" }, { status: 400 });

	const db = getDb(env);
	const [original] = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
	if (!original?.mailboxId || original.direction !== "inbound") return NextResponse.json({ error: "Message not found" }, { status: 404 });
	const access = await getMailboxAccessLevel(db, user, original.mailboxId);
	if (!access?.canRead) return NextResponse.json({ error: "Message not found" }, { status: 404 });

	const [mailbox] = await db
		.select({ localPart: mailboxes.localPart, hostname: domains.hostname, signature: mailboxes.signature })
		.from(mailboxes)
		.innerJoin(domains, eq(mailboxes.domainId, domains.id))
		.where(eq(mailboxes.id, original.mailboxId))
		.limit(1);
	if (!mailbox) return NextResponse.json({ error: "Mailbox not found" }, { status: 404 });

	const recipient = original.replyTo?.trim() || original.fromAddr;
	const text = parsed.data.text;
	const sent = new Date(original.createdAt instanceof Date ? original.createdAt : Number(original.createdAt) * 1000);
	const attribution = `On ${sent.toUTCString()}, ${original.fromAddr} wrote:`;
	const quotedText = original.textBody ? `\n\n${attribution}\n${quoteText(original.textBody)}` : "";
	const signatureHtml = mailbox.signature?.trim() ? `<br><br><div class="mailos-signature">${mailbox.signature}</div>` : "";
	const html = `<div dir="auto">${escapeHtml(text).replace(/\n/g, "<br>")}</div>${signatureHtml}`
		+ (original.htmlBody || original.textBody
			? `<br><div class="gmail_quote"><div>${escapeHtml(attribution)}</div><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${original.htmlBody ?? escapeHtml(original.textBody ?? "").replace(/\n/g, "<br>")}</blockquote></div>`
			: "");
	const references = [original.references, original.providerMessageId].filter(Boolean).join(" ");

	try {
		const result = await sendEmail(env, {
			userId: user.id,
			mailboxId: original.mailboxId,
			from: `${mailbox.localPart}@${mailbox.hostname}`,
			to: recipient,
			subject: replySubject(original.subject),
			text: text + quotedText,
			html,
			inReplyTo: original.providerMessageId ?? undefined,
			references: references || undefined,
			threadId: original.threadId ?? undefined,
			publicOrigin: new URL(request.url).origin,
		});
		// Replying means it has been read.
		await db.update(messages).set({ read: true }).where(eq(messages.id, messageId));
		return NextResponse.json({ ok: true, messageId: result.messageId });
	} catch (error) {
		const message = error instanceof Error ? error.message : "Send failed";
		return NextResponse.json({ error: message }, { status: getSendErrorStatus(message) });
	}
}
