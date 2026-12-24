/**
 * Full-control MCP tools, each behind its own permission that the person grants on the "Allow access"
 * screen or when creating a key:
 * - mcp:send: send and schedule email without a review step (send_email, send_draft, reschedule_send).
 * - mcp:campaigns: bulk sending with campaigns (list, create, test, start, pause, resume, cancel).
 * Every call is written to the server log (audit.ts), and sender checks, daily limits, sending windows and unsubscribe handling are the
 * same as when the person does it in MailOS.
 */
import { and, eq } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getDb } from "@/db";
import { messages } from "@/db/schema";
import { createCampaign, getCampaign, listCampaigns, sendCampaignTest, setCampaignState } from "@/lib/campaigns/service";
import { loadMessageAttachmentContents } from "@/lib/email/attachments";
import { rescheduleScheduledSend } from "@/lib/email/scheduled";
import { enqueueOutboundJob, sendEmail } from "@/lib/email/send";
import { findReplyParent } from "@/lib/email/threading";
import { getMailboxAccessLevel, listAccessibleMailboxes } from "@/lib/mailboxes/access";
import type { CampaignSchedule } from "@/lib/campaigns/schedule";
import type { McpPrincipal } from "./types";

type Output = { content: { type: "text"; text: string }[]; isError: boolean };
const output = (value: unknown, isError = false): Output => ({ content: [{ type: "text", text: JSON.stringify(value) }], isError });
const failure = (error: unknown, fallback: string) => output({ error: error instanceof Error ? error.message : fallback }, true);

const recipients = z.union([z.string().max(5000), z.array(z.string().max(500)).max(50)]);
const isoTime = z.string().datetime({ offset: true }).describe("ISO 8601 time with a time zone, e.g. 2026-12-20T09:00:00+05:00");

/** Changing or cancelling a scheduled send needs the same mailbox permission as sending, like in the app. */
export async function canSendFromMailbox(env: CloudflareEnv, principal: McpPrincipal, mailboxId: string): Promise<boolean> {
	const access = await getMailboxAccessLevel(getDb(env), principal.user, mailboxId);
	return !!access && (access.canSendAs || access.canSendOnBehalf);
}

function futureOrNow(value: string | undefined): string | undefined | Error {
	if (!value) return undefined;
	const time = Date.parse(value);
	if (Number.isNaN(time)) return new Error("scheduledAt is not a valid time");
	if (time < Date.now() - 60_000) return new Error("scheduledAt is in the past");
	return new Date(time).toISOString();
}

export function registerSendTools(server: McpServer, env: CloudflareEnv, principal: McpPrincipal, baseUrl: string) {
	const canSend = principal.scopes.includes("mcp:send");
	const canCampaign = principal.scopes.includes("mcp:campaigns");
	const allowed = (mailboxId: string) => principal.mailboxIds.includes(mailboxId);

	async function mailboxAddress(mailboxId: string): Promise<string | null> {
		const rows = await listAccessibleMailboxes(getDb(env), principal.user);
		const row = rows.find((item) => item.id === mailboxId);
		return row ? `${row.localPart}@${row.hostname}` : null;
	}

	if (canSend) {
		server.registerTool("send_email", {
			description: "Send an email from an allowed mailbox now, or at scheduledAt. This delivers real email to its recipients; once sent it cannot be recalled.",
			inputSchema: z.object({
				mailboxId: z.string().min(1),
				to: recipients, cc: recipients.optional(), bcc: recipients.optional(),
				subject: z.string().min(1).max(500),
				text: z.string().max(500_000).optional().describe("Plain-text body"),
				html: z.string().max(2_000_000).optional().describe("HTML body (optional)"),
				from: z.string().max(500).optional().describe("Sender address; defaults to the mailbox's own address"),
				scheduledAt: isoTime.optional().describe("Send later at this time; leave out to send now"),
				inReplyTo: z.string().max(998).optional().describe("For a reply: the id of the email you are answering"),
				threadId: z.string().max(998).optional().describe("For a reply: the threadId of the conversation"),
			}),
			annotations: { destructiveHint: true, openWorldHint: true },
		}, async (args) => {
			if (!allowed(args.mailboxId)) return output({ error: "Permission denied" }, true);
			if (!args.text && !args.html) return output({ error: "Give text or html" }, true);
			const scheduledAt = futureOrNow(args.scheduledAt);
			if (scheduledAt instanceof Error) return output({ error: scheduledAt.message }, true);
			const from = args.from ?? await mailboxAddress(args.mailboxId);
			if (!from) return output({ error: "Mailbox not found" }, true);
			try {
				const parent = await findReplyParent(getDb(env), args.mailboxId, args);
				const result = await sendEmail(env, { userId: principal.user.id, mailboxId: args.mailboxId, from, to: args.to, cc: args.cc, bcc: args.bcc, subject: args.subject, text: args.text, html: args.html, inReplyTo: parent ? parent.inReplyTo : args.inReplyTo, references: parent?.references, threadId: parent ? parent.threadId : args.threadId, scheduledAt, publicOrigin: baseUrl });
				return output({ status: result.scheduled ? "scheduled" : "sent", messageId: result.messageId, scheduledAt: result.scheduledAt ?? null });
			} catch (error) { return failure(error, "Send failed"); }
		});

		server.registerTool("send_draft", {
			description: "Send a saved draft now, or at scheduledAt. This delivers real email to its recipients; once sent it cannot be recalled.",
			inputSchema: z.object({ mailboxId: z.string().min(1), draftId: z.string().min(1), scheduledAt: isoTime.optional() }),
			annotations: { destructiveHint: true, openWorldHint: true },
		}, async ({ mailboxId, draftId, scheduledAt: when }) => {
			if (!allowed(mailboxId)) return output({ error: "Permission denied" }, true);
			const scheduledAt = futureOrNow(when);
			if (scheduledAt instanceof Error) return output({ error: scheduledAt.message }, true);
			const db = getDb(env);
			const [draft] = await db.select().from(messages).where(and(eq(messages.id, draftId), eq(messages.userId, principal.user.id), eq(messages.status, "draft"))).limit(1);
			if (!draft || draft.mailboxId !== mailboxId) return output({ error: "Draft not found" }, true);
			if (!draft.toAddr?.trim()) return output({ error: "The draft has no recipient" }, true);
			// Claimed before sending, so the same draft called twice at once goes out once.
			const claimed = await db.update(messages).set({ status: "trash" }).where(and(eq(messages.id, draft.id), eq(messages.status, "draft"))).returning({ id: messages.id });
			if (!claimed.length) return output({ error: "This draft is already being sent" }, true);
			try {
				const result = await sendEmail(env, {
					userId: principal.user.id, mailboxId, from: draft.fromAddr, to: draft.toAddr, cc: draft.ccAddr || undefined, bcc: draft.bccAddr || undefined,
					subject: draft.subject || "(no subject)", text: draft.textBody || undefined, html: draft.htmlBody || undefined,
					inReplyTo: draft.inReplyTo, references: draft.references, threadId: draft.threadId,
					attachments: await loadMessageAttachmentContents(env, draft.id), scheduledAt, publicOrigin: baseUrl,
				});
				return output({ status: result.scheduled ? "scheduled" : "sent", messageId: result.messageId, scheduledAt: result.scheduledAt ?? null });
			} catch (error) {
				await db.update(messages).set({ status: "draft" }).where(and(eq(messages.id, draft.id), eq(messages.status, "trash")));
				return failure(error, "Send failed");
			}
		});

		server.registerTool("reschedule_send", {
			description: "Move a scheduled email (from the Scheduled folder) to a new send time.",
			inputSchema: z.object({ mailboxId: z.string().min(1), messageId: z.string().min(1), scheduledAt: isoTime }),
		}, async ({ mailboxId, messageId, scheduledAt }) => {
			if (!allowed(mailboxId)) return output({ error: "Permission denied" }, true);
			const when = futureOrNow(scheduledAt);
			if (!when || when instanceof Error) return output({ error: when instanceof Error ? when.message : "scheduledAt is required" }, true);
			const db = getDb(env);
			const [row] = await db.select({ mailboxId: messages.mailboxId, status: messages.status }).from(messages).where(eq(messages.id, messageId)).limit(1);
			if (row?.mailboxId !== mailboxId || row.status !== "queued") return output({ error: "Scheduled email not found" }, true);
			if (!await canSendFromMailbox(env, principal, mailboxId)) return output({ error: "You cannot change scheduled sends from this mailbox" }, true);
			const jobId = await rescheduleScheduledSend(db, messageId, new Date(when));
			if (!jobId) return output({ error: "This email is already being sent" }, true);
			// The queued wake-up still holds the old time; an earlier send time only works with a fresh one.
			await enqueueOutboundJob(env, jobId, messageId, new Date(when));
			return output({ messageId, scheduledAt: when });
		});
	}

	if (canCampaign) {
		const visible = async (campaignId: string) => {
			const campaign = await getCampaign(env, principal.user.id, campaignId);
			if (!allowed(campaign.mailboxId)) throw new Error("Campaign not found");
			return campaign;
		};

		server.registerTool("list_campaigns", { description: "List bulk-email campaigns with their progress (sent, queued, failed, unsubscribed).", inputSchema: z.object({}) }, async () => {
			try { return output((await listCampaigns(env, principal.user.id)).filter((campaign) => allowed(campaign.mailboxId)).map(({ bodyTemplate: _body, ...rest }) => rest)); }
			catch (error) { return failure(error, "Could not list campaigns"); }
		});

		server.registerTool("get_campaign", { description: "Read one campaign: its message, schedule and progress.", inputSchema: z.object({ campaignId: z.string().min(1) }) }, async ({ campaignId }) => {
			try { return output(await visible(campaignId)); }
			catch (error) { return failure(error, "Campaign not found"); }
		});

		server.registerTool("create_campaign", {
			description: "Create a bulk-email campaign: one personal email per recipient, sent slowly within a daily limit and sending window, with an unsubscribe link. Subject and body may contain {{name}} or {{any field}} placeholders, filled from each recipient's fields. Created as a draft unless start is true.",
			inputSchema: z.object({
				mailboxId: z.string().min(1),
				name: z.string().min(1).max(200),
				subject: z.string().min(1).max(500),
				body: z.string().min(1).max(100_000).describe("Plain text; blank lines start new paragraphs"),
				recipients: z.array(z.object({ email: z.string().min(3).max(320), name: z.string().max(200).optional(), fields: z.record(z.string(), z.string().max(5000)).optional() })).min(1).max(5000),
				fromAddress: z.string().max(500).optional().describe("Defaults to the mailbox's own address"),
				schedule: z.object({
					timeZone: z.string().max(100).optional(), startAt: isoTime.optional(), dailyLimit: z.number().int().min(1).max(10_000).optional(),
					windowStart: z.string().max(5).optional().describe("HH:MM"), windowEnd: z.string().max(5).optional().describe("HH:MM"),
					days: z.array(z.number().int().min(0).max(6)).max(7).optional().describe("0 = Sunday … 6 = Saturday"),
					minGapSeconds: z.number().int().min(0).optional(), maxGapSeconds: z.number().int().min(0).optional(),
				}).optional(),
				trackOpens: z.boolean().optional(),
				start: z.boolean().optional().describe("Start sending right away (or at schedule.startAt)"),
			}),
			annotations: { destructiveHint: true, openWorldHint: true },
		}, async (args) => {
			if (!allowed(args.mailboxId)) return output({ error: "Permission denied" }, true);
			const fromAddress = args.fromAddress ?? await mailboxAddress(args.mailboxId);
			if (!fromAddress) return output({ error: "Mailbox not found" }, true);
			const rows = args.recipients.map((recipient) => ({ ...recipient.fields, email: recipient.email, name: recipient.name ?? "" }));
			try {
				let campaign = await createCampaign(env, principal.user.id, {
					name: args.name, mailboxId: args.mailboxId, fromAddress, subjectTemplate: args.subject, bodyTemplate: args.body,
					settings: { schedule: { ...args.schedule } as CampaignSchedule, columns: { email: "email", name: "name", subject: null, body: null }, trackOpens: args.trackOpens === true, unsubscribeLink: true, stopAfterFailures: 5 },
					rows,
				}, baseUrl);
				if (args.start) campaign = await setCampaignState(env, principal.user.id, campaign.id, "start");
				const { bodyTemplate: _body, ...summary } = campaign;
				return output(summary);
			} catch (error) { return failure(error, "Could not create the campaign"); }
		});

		server.registerTool("send_campaign_test", { description: "Send one test email of a campaign to the signed-in person's own address.", inputSchema: z.object({ campaignId: z.string().min(1) }) }, async ({ campaignId }) => {
			try { await visible(campaignId); return output(await sendCampaignTest(env, principal.user.id, campaignId)); }
			catch (error) { return failure(error, "Test failed"); }
		});

		server.registerTool("control_campaign", {
			description: "Start, pause, resume or cancel a campaign. Starting sends to every recipient over time.",
			inputSchema: z.object({ campaignId: z.string().min(1), action: z.enum(["start", "pause", "resume", "cancel"]) }),
			annotations: { destructiveHint: true, openWorldHint: true },
		}, async ({ campaignId, action }) => {
			try {
				await visible(campaignId);
				const { bodyTemplate: _body, ...summary } = await setCampaignState(env, principal.user.id, campaignId, action);
				return output(summary);
			} catch (error) { return failure(error, "Could not change the campaign"); }
		});
	}
}
