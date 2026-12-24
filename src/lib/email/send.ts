import { and, eq, isNotNull } from "drizzle-orm";
import { getDb } from "@/db";
import { messages, outboundJobs } from "@/db/schema";
import { newId } from "@/lib/ids";
import { buildSnippet } from "@/lib/email/parse";
import { dispatchWebhooks } from "@/lib/email/webhooks";
import { upsertContactFromAddress } from "@/lib/contacts/service";
import { getAuthorizedSenderAddress } from "@/lib/email/sender";
import { getEmailAddressList, joinEmailAddressList, splitEmailAddressList } from "@/lib/email/address";
import { findReplyParent, formatMessageIdHeader, normalizeMessageId, parseMessageIdList } from "@/lib/email/threading";
import { createAuditLog } from "@/lib/mailboxes/audit";
import { loadMessageAttachmentContents, storeMessageAttachments, validateAttachments } from "@/lib/email/attachments";
import type { AttachmentContent } from "@/lib/email/attachment-types";
import { getOutboundAttachmentMaxMb } from "@/lib/email/attachment-policy";
import { getOutboundProviderConfig, sendThroughProvider } from "@/lib/email/outbound-provider";
import { isDailyLimitError, nextUsageReset } from "@/lib/email/overflow";
import { prepareCloudflareAttachments } from "@/lib/email/cloud-attachment-utils";
import { holdCampaignRecipient, withdrawBlockedCampaignMessage } from "@/lib/campaigns/delivery";
import { ensureTrackingToken, getTrackingHostForSender } from "@/lib/tracking/open-tracking";
import { setFollowUp } from "@/lib/follow-ups/service";
import { buildTrackingPixelUrl, injectTrackingPixel, resolveTrackingOrigin } from "@/lib/tracking/open-tracking-utils";
import { getComposePreferences } from "@/lib/compose/preferences";
import { applyEmailBranding } from "@/lib/branding/email";
import { getBranding } from "@/lib/branding/service";

export type SendEmailInput = {
	userId: string;
	from: string;
	/** One header-style list or an array; each entry may carry a display name. */
	to: string | string[];
	cc?: string | string[];
	bcc?: string | string[];
	subject: string;
	html?: string;
	text?: string;
	headers?: Record<string, string>;
	/** Message-ID of the message being replied to, with or without angle brackets. */
	inReplyTo?: string | null;
	/** References chain, as a header string or a list of Message-IDs. */
	references?: string | string[] | null;
	/** Conversation to file the sent copy under; defaults to its own Message-ID. */
	threadId?: string | null;
	mailboxId: string;
	attachments?: AttachmentContent[];
	/** Future delivery time. Values at or before the current time send immediately. */
	scheduledAt?: string | Date;
	/** Hold the send for the user's undo window (via the scheduled queue) so they can cancel it. */
	undoSend?: boolean;
	/** Add a read-receipt pixel to the HTML part (the stored Sent copy stays without it). */
	trackOpens?: boolean;
	/** Bring the thread back to the inbox after this many days unless a reply arrives. */
	followUpDays?: number;
	publicOrigin?: string;
	/** The HTML is already a complete designed layout: don't wrap it in the organisation's outbound template. */
	skipBranding?: boolean;
	/**
	 * Wrap this message in the organisation's own email layout (Admin → Branding → Email). Off unless the
	 * sender asks for it: mail people write goes out as written, like Gmail, never inside a branded card.
	 */
	brandLayout?: boolean;
	/** The recipients were typed in by a stranger (a booking page): don't add them to the sender's trusted contacts. */
	skipContacts?: boolean;
	/**
	 * The campaign recipient this message belongs to. Campaign mail always goes through the queue, is
	 * checked against the unsubscribe list just before delivery, and keeps to the campaign's own hours.
	 */
	campaignRecipientId?: string;
};

export type SendEmailResult = {
	messageId: string;
	scheduled?: boolean;
	undoSeconds?: number;
	undoRemainingMs?: number;
	scheduledAt?: string;
	/** Today's sending limit is reached: the message waits in Scheduled until `scheduledAt`. */
	held?: boolean;
};

const MAX_RECIPIENTS = 50;
const MAX_QUEUE_DELAY_SECONDS = 24 * 60 * 60;

type PreparedDelivery = {
	input: SendEmailInput;
	messageId: string;
	jobId: string;
	from: string;
	mailboxId: string;
	to: string[];
	cc: string[];
	bcc: string[];
	headers: Record<string, string>;
	attachments: AttachmentContent[];
};

function toRecipientList(value: string | string[] | undefined): string[] {
	const entries = Array.isArray(value) ? value : splitEmailAddressList(value);
	const seen = new Set<string>();
	const result: string[] = [];
	for (const entry of entries) {
		const [address] = getEmailAddressList(entry);
		if (!address || seen.has(address)) continue;
		seen.add(address);
		result.push(entry.trim());
	}
	return result;
}

export async function sendEmail(
	env: CloudflareEnv,
	request: SendEmailInput,
): Promise<SendEmailResult> {
	const db = getDb(env);
	const sender = await getAuthorizedSenderAddress(env, request);
	let input = request;
	if (input.inReplyTo) {
		// The answered email decides the conversation: the id a page or a draft holds may be from before that email moved.
		const parent = await findReplyParent(db, sender.mailboxId, { inReplyTo: input.inReplyTo, threadId: input.threadId });
		if (parent && input.threadId) input = { ...input, threadId: parent.threadId ?? input.threadId };
		else if (parent) input = { ...input, threadId: parent.threadId, inReplyTo: parent.inReplyTo ?? input.inReplyTo, references: input.references?.length ? input.references : parent.references };
	}
	const attachments = input.attachments ?? [];
	validateAttachments(attachments);
	const maxAttachmentMb = await getOutboundAttachmentMaxMb(env);
	const maxAttachmentBytes = maxAttachmentMb * 1_000_000;
	if (attachments.some((attachment) => attachment.content.byteLength > maxAttachmentBytes) ||
		attachments.reduce((total, attachment) => total + attachment.content.byteLength, 0) > maxAttachmentBytes) {
		throw new Error(`Attachments exceed the administrator's ${maxAttachmentMb} MB outgoing limit`);
	}
	if (input.subject.length > 998) throw new Error("Subject exceeds Cloudflare's 998-character limit");

	const to = toRecipientList(input.to);
	const cc = toRecipientList(input.cc);
	const bcc = toRecipientList(input.bcc);
	if (to.length === 0) throw new Error("At least one recipient is required");
	if (to.length + cc.length + bcc.length > MAX_RECIPIENTS) {
		throw new Error(`A message can have at most ${MAX_RECIPIENTS} recipients`);
	}
	if (!input.skipContacts) for (const address of [...to, ...cc, ...bcc]) {
		await upsertContactFromAddress(env, { userId: input.userId, address, source: "outbound" });
	}

	const inReplyTo = normalizeMessageId(input.inReplyTo);
	const references = Array.isArray(input.references)
		? input.references.map((id) => normalizeMessageId(id)).filter((id): id is string => !!id)
		: parseMessageIdList(input.references);
	const headers: Record<string, string> = { ...input.headers };
	if (inReplyTo) headers["In-Reply-To"] = `<${inReplyTo}>`;
	if (references.length > 0) headers.References = formatMessageIdHeader(references);
	if (new TextEncoder().encode(Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join("")).byteLength > 16 * 1024) {
		throw new Error("Headers exceed Cloudflare's 16 KB limit");
	}

	const messageId = newId("msg");
	const requestedSchedule = input.scheduledAt ? new Date(input.scheduledAt) : null;
	const userScheduledAt = requestedSchedule && (requestedSchedule.getTime() > Date.now() || input.campaignRecipientId)
		? requestedSchedule
		: null;
	// An explicit schedule wins; otherwise an undoable send waits out the user's undo window.
	const undoSeconds = !userScheduledAt && input.undoSend ? (await getComposePreferences(env, input.userId)).undoSendSeconds : 0;
	const scheduledAt = userScheduledAt ?? (undoSeconds > 0 ? new Date(Date.now() + undoSeconds * 1000) : null);
	const snippet = buildSnippet(input.text ?? null, input.html ?? null);
	const toAddr = joinEmailAddressList(to);

	await db.insert(messages).values({
		id: messageId,
		userId: input.userId,
		mailboxId: sender.mailboxId,
		direction: "outbound",
		fromAddr: sender.fromAddr,
		toAddr,
		ccAddr: cc.length ? joinEmailAddressList(cc) : null,
		bccAddr: bcc.length ? joinEmailAddressList(bcc) : null,
		subject: input.subject,
		snippet,
		textBody: input.text ?? null,
		htmlBody: input.html ?? null,
		status: "queued",
		read: true,
		threadId: input.threadId ?? null,
		inReplyTo,
		references: references.length ? references.join(" ") : null,
	});
	try {
		const stored = await storeMessageAttachments(env, messageId, attachments);
		stored.forEach((attachment, index) => { attachments[index].storageId = attachment.id; });
	} catch (error) {
		await db.delete(messages).where(eq(messages.id, messageId));
		throw error;
	}

	const jobId = newId("job");
	await db.insert(outboundJobs).values({
		id: jobId,
		userId: input.userId,
		messageId,
		// An immediate send is claimed from the start, so the sweep never takes it for a waiting one.
		status: scheduledAt ? "queued" : "sending",
		error: scheduledAt ? null : CLAIMED,
		payload: JSON.stringify({
			...input,
			from: sender.fromAddr,
			to,
			cc,
			bcc,
			mailboxId: sender.mailboxId,
			attachments: attachments.map(({ content: _content, ...attachment }) => attachment),
		}),
		scheduledAt,
	});

	const delivery: PreparedDelivery = {
		input: { ...input, attachments: undefined },
		messageId,
		jobId,
		from: sender.fromAddr,
		mailboxId: sender.mailboxId,
		to,
		cc,
		bcc,
		headers,
		attachments,
	};
	if (scheduledAt) {
		await enqueueScheduledDelivery(env, delivery, scheduledAt);
		if (userScheduledAt) {
			return { messageId, scheduled: true, scheduledAt: scheduledAt.toISOString() };
		}
		// Send the window as a duration: client and server clocks need not agree.
		return {
			messageId,
			scheduled: true,
			undoSeconds,
			undoRemainingMs: Math.max(0, scheduledAt.getTime() - Date.now()),
		};
	}

	// A person writing in the composer can wait for tomorrow's limit; API callers get the error at once.
	const heldUntil = await deliverEmail(env, delivery, { holdWhenFull: !!input.undoSend });
	return heldUntil ? { messageId, scheduled: true, held: true, scheduledAt: heldUntil.toISOString() } : { messageId };
}

/**
 * Stored in `outbound_jobs.error` while a worker prepares the message. Only a job that stopped while it says
 * this is known to be unsent: older versions marked neither this nor the hand-over.
 */
export const CLAIMED = "claimed";

/**
 * Stored in `outbound_jobs.error` just before the message is given to a sending service. A job that
 * stops while it says this may or may not have been sent, so it is never sent again automatically.
 */
export const HANDED_OFF = "handed-off";

/**
 * Records that this worker is about to hand the message over. Only one worker can do so for a job, so a
 * job the sweep returned to the queue cannot also be sent by the worker that had stalled on it.
 */
async function markHandedOff(db: ReturnType<typeof getDb>, jobId: string): Promise<boolean> {
	const rows = await db
		.update(outboundJobs)
		.set({ error: HANDED_OFF, updatedAt: new Date() })
		.where(and(eq(outboundJobs.id, jobId), eq(outboundJobs.status, "sending"), eq(outboundJobs.error, CLAIMED)))
		.returning({ id: outboundJobs.id });
	return rows.length > 0;
}

/**
 * `holdWhenFull`: a message that finds every sending service at its daily limit goes back in the queue
 * for just after midnight UTC (campaign mail: the campaign's next sending hours) instead of failing.
 * Returns the new send time of a held message, or null.
 */
async function deliverEmail(env: CloudflareEnv, delivery: PreparedDelivery, options: { holdWhenFull?: boolean } = {}): Promise<Date | null> {
	const { input, messageId, jobId, from, mailboxId, to, cc, bcc, headers, attachments } = delivery;
	const db = getDb(env);
	const toAddr = joinEmailAddressList(to);
	let accepted = false;
	try {
		const provider = await getOutboundProviderConfig(env, from);
		const branding = await getBranding(env);
		const branded = !input.brandLayout || input.skipBranding
			? { html: input.html, text: input.text, attachments }
			: await applyEmailBranding(env, "outbound", {
				html: input.html,
				text: input.text,
				attachments,
			}, branding.appName);
		// Cloudflare's 5 MiB cap forces big files into download links; Resend takes
		// the attachments directly (the admin's outgoing limit still applies).
		const prepared = provider.provider === "cloudflare"
			? await prepareCloudflareAttachments(env, branded.attachments, {
				subject: input.subject,
				html: branded.html,
				text: branded.text,
				headers,
				publicOrigin: input.publicOrigin,
			})
			: { attachments: branded.attachments, html: branded.html, text: branded.text };
		if (prepared.text !== input.text || prepared.html !== input.html) {
			await db.update(messages).set({ textBody: prepared.text ?? null, htmlBody: prepared.html ?? null }).where(eq(messages.id, messageId));
		}
		const html = input.trackOpens && prepared.html ? await withTrackingPixel(env, messageId, from, prepared.html, input.publicOrigin) : prepared.html;
		if (!(await markHandedOff(db, jobId))) return null;
		const response = await sendThroughProvider(
			env,
			provider,
			{
				from,
				to,
				cc,
				bcc,
				subject: input.subject,
				headers,
				html,
				text: prepared.text,
				attachments: prepared.attachments.map((attachment) => ({
					filename: attachment.filename,
					type: attachment.type,
					content: attachment.content,
					disposition: attachment.disposition === "inline" && attachment.contentId ? "inline" : "attachment",
					contentId: attachment.contentId,
				})),
			},
			jobId,
		);
		accepted = true;

		// A fresh message starts its own conversation; Cloudflare's Message-ID is what
		// any reply will name in In-Reply-To, so key the thread by it.
		// Saved together: the sweep and a campaign only settle a send whose message and job agree.
		await db.batch([
			db
				.update(messages)
				.set({
					status: "sent",
					providerMessageId: response.messageId,
					// A reply keeps the conversation it is in now; it may have moved while it waited to be sent.
					...(input.threadId ? {} : { threadId: normalizeMessageId(response.messageId) ?? messageId }),
				})
				.where(eq(messages.id, messageId)),
			db.update(outboundJobs).set({ status: "sent", error: null, updatedAt: new Date() }).where(eq(outboundJobs.id, jobId)),
		]);
		if (input.followUpDays) {
			// The message is already out; a reminder that cannot be stored must not fail the send.
			await setFollowUp(env, { messageId, userId: input.userId, days: input.followUpDays }).catch((error) => console.error("Follow-up reminder skipped", error));
		}

		await dispatchWebhooks(env, input.userId, "message.outbound", {
			messageId,
			providerMessageId: response.messageId,
			to: toAddr,
			cc: cc.length ? joinEmailAddressList(cc) : undefined,
		});
		await createAuditLog(env, {
			actorUserId: input.userId,
			mailboxId,
			messageId,
			action: "email.send",
			metadata: { to: toAddr, cc: cc.length ? joinEmailAddressList(cc) : undefined, subject: input.subject },
		});
		return null;
	} catch (err) {
		const error = err instanceof Error ? err.message : "Send failed";
		if (accepted) {
			// The email is out: a webhook, log or status update that failed must not report it as unsent.
			console.error("Follow-up work after a sent email failed", { messageId, error });
			return null;
		}
		if (options.holdWhenFull && isDailyLimitError(err)) {
			const reset = nextUsageReset();
			const retryAt = (input.campaignRecipientId ? await holdCampaignRecipient(env, input.campaignRecipientId, reset).catch(() => null) : null) ?? reset;
			await db.update(outboundJobs).set({ status: "queued", scheduledAt: retryAt, error, updatedAt: new Date() }).where(eq(outboundJobs.id, jobId));
			await enqueueOutboundJob(env, jobId, messageId, retryAt);
			return retryAt;
		}
		await db.update(messages).set({ status: "failed" }).where(eq(messages.id, messageId));
		await db
			.update(outboundJobs)
			.set({ status: "failed", error, updatedAt: new Date() })
			.where(eq(outboundJobs.id, jobId));
		await dispatchWebhooks(env, input.userId, "message.failed", { messageId, error });
		throw err;
	}
}

/**
 * The sender domain's own pixel host wins over APP_URL so the pixel matches the From domain.
 * A missing origin or an unapplied migration sends the message untracked rather than failing it.
 */
async function withTrackingPixel(env: CloudflareEnv, messageId: string, from: string, html: string, publicOrigin: string | undefined): Promise<string> {
	try {
		const host = await getTrackingHostForSender(env, from);
		const origin = host ? `https://${host}` : resolveTrackingOrigin(env.APP_URL, publicOrigin);
		if (!origin) return html;
		const token = await ensureTrackingToken(env, messageId);
		return injectTrackingPixel(html, buildTrackingPixelUrl(origin, token));
	} catch (error) {
		console.error("Read receipt skipped", error);
		return html;
	}
}

export type OutboundQueueMessage = {
	kind: "email.scheduled";
	jobId: string;
	messageId: string;
	scheduledAt: string;
};

/**
 * Wakes the outbound queue when a job is due; runs again at the delay cap for later times. The stored job is
 * what gets sent, so a queue that cannot be reached is not an error: the 5-minute sweep finds the job.
 */
export async function enqueueOutboundJob(
	env: CloudflareEnv,
	jobId: string,
	messageId: string,
	scheduledAt: Date,
): Promise<void> {
	const delaySeconds = Math.min(
		MAX_QUEUE_DELAY_SECONDS,
		Math.max(1, Math.ceil((scheduledAt.getTime() - Date.now()) / 1000)),
	);
	try {
		await env.OUTBOUND_QUEUE.send(
			{
				kind: "email.scheduled",
				jobId,
				messageId,
				scheduledAt: scheduledAt.toISOString(),
			},
			{ delaySeconds },
		);
	} catch (error) {
		console.error("Outbound job not queued; the sweep will pick it up", { jobId, error });
	}
}

async function enqueueScheduledDelivery(
	env: CloudflareEnv,
	delivery: PreparedDelivery,
	scheduledAt: Date,
): Promise<void> {
	await enqueueOutboundJob(env, delivery.jobId, delivery.messageId, scheduledAt);
}

function deliveryFromJob(jobId: string, messageId: string, payload: string): PreparedDelivery {
	const input = JSON.parse(payload) as SendEmailInput;
	const to = toRecipientList(input.to);
	const cc = toRecipientList(input.cc);
	const bcc = toRecipientList(input.bcc);
	const inReplyTo = normalizeMessageId(input.inReplyTo);
	const references = Array.isArray(input.references)
		? input.references.map((id) => normalizeMessageId(id)).filter((id): id is string => !!id)
		: parseMessageIdList(input.references);
	const headers: Record<string, string> = { ...input.headers };
	if (inReplyTo) headers["In-Reply-To"] = `<${inReplyTo}>`;
	if (references.length > 0) headers.References = formatMessageIdHeader(references);
	return {
		input,
		messageId,
		jobId,
		from: input.from,
		mailboxId: input.mailboxId,
		to,
		cc,
		bcc,
		headers,
		attachments: [],
	};
}

/** With `dueAt`, the claim also requires the job to still hold that send time, so a
 * reschedule that lands after the due check cannot be overtaken by the old time. */
function claimJob(db: ReturnType<typeof getDb>, jobId: string, dueAt?: Date | null) {
	return db
		.update(outboundJobs)
		.set({ status: "sending", error: CLAIMED, updatedAt: new Date() })
		.where(and(
			eq(outboundJobs.id, jobId),
			eq(outboundJobs.status, "queued"),
			...(dueAt ? [eq(outboundJobs.scheduledAt, dueAt)] : []),
		))
		.returning({ id: outboundJobs.id });
}

/**
 * Sends a scheduled message before its due time. The job is claimed the same way
 * the queue consumer claims it, so send-now and the queued delivery cannot both send.
 * Returns null when the message has already left the queue. When today's sending limit is reached the
 * message goes back to waiting and `heldUntil` says until when.
 */
export async function sendScheduledMessageNow(env: CloudflareEnv, messageId: string): Promise<{ heldUntil: Date | null } | null> {
	const db = getDb(env);
	const [job] = await db
		.select({ id: outboundJobs.id, payload: outboundJobs.payload })
		.from(outboundJobs)
		.where(and(eq(outboundJobs.messageId, messageId), eq(outboundJobs.status, "queued"), isNotNull(outboundJobs.scheduledAt)))
		.limit(1);
	if (!job) return null;
	const delivery = deliveryFromJob(job.id, messageId, job.payload);
	if (await withdrawBlockedCampaignMessage(env, delivery.input.campaignRecipientId, messageId)) return null;
	// Load first: a failure here must leave the job queued so the scheduled send can retry.
	delivery.attachments = await loadMessageAttachmentContents(env, messageId);
	const claimed = await claimJob(db, job.id);
	if (!claimed.length) return null;
	return { heldUntil: await deliverEmail(env, delivery, { holdWhenFull: true }) };
}

/** A waiting message moved here by hand is not sent any more. */
const DISCARDED_STATUSES = new Set(["trash", "spam", "draft"]);

export async function processOutboundQueue(
	env: CloudflareEnv,
	payload: OutboundQueueMessage,
): Promise<void> {
	const db = getDb(env);
	const [job] = await db
		.select({ status: outboundJobs.status, payload: outboundJobs.payload, scheduledAt: outboundJobs.scheduledAt, messageStatus: messages.status })
		.from(outboundJobs)
		.leftJoin(messages, eq(outboundJobs.messageId, messages.id))
		.where(eq(outboundJobs.id, payload.jobId))
		.limit(1);
	if (!job || job.status !== "queued") return;
	if (!job.messageStatus || DISCARDED_STATUSES.has(job.messageStatus)) {
		// The message was deleted or thrown away while it waited; that means "do not send".
		await db.delete(outboundJobs).where(and(eq(outboundJobs.id, payload.jobId), eq(outboundJobs.status, "queued")));
		return;
	}
	// The job row is authoritative: rescheduling edits it while queued messages
	// already in flight still carry the old time.
	const scheduledAt = job.scheduledAt ?? new Date(payload.scheduledAt);
	const delivery = deliveryFromJob(payload.jobId, payload.messageId, job.payload);
	if (scheduledAt.getTime() > Date.now()) {
		await enqueueScheduledDelivery(env, delivery, scheduledAt);
		return;
	}
	if (await withdrawBlockedCampaignMessage(env, delivery.input.campaignRecipientId, payload.messageId)) return;
	// Load first: once the job is claimed a retry no longer picks it up.
	delivery.attachments = await loadMessageAttachmentContents(env, payload.messageId);
	// Claim the job before delivering. Cancelling deletes only a job that is still
	// "queued", so exactly one of cancel and delivery wins.
	const claimed = await claimJob(db, payload.jobId, job.scheduledAt);
	if (!claimed.length) {
		// Lost to a cancel or another consumer, or the send time moved after we
		// read it. In the last case the job is still queued: look again.
		const [current] = await db.select({ status: outboundJobs.status }).from(outboundJobs).where(eq(outboundJobs.id, payload.jobId)).limit(1);
		if (current?.status === "queued") await processOutboundQueue(env, payload);
		return;
	}
	await deliverEmail(env, delivery, { holdWhenFull: true });
}
