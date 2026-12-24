import { and, asc, desc, eq, getTableColumns, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { campaignRecipients, campaigns, campaignSuppressions, mailboxes, outboundJobs } from "@/db/schema";
import { newId } from "@/lib/ids";
import { getAuthorizedSenderAddress } from "@/lib/email/sender";
import { sendEmail } from "@/lib/email/send";
import { schemaDialect } from "@/db/dialect";
import { takeBackQueued } from "./delivery";
import { normalizeDesign } from "./design";
import { cleanEmail, isValidRecipientEmail, renderMessage } from "./merge";
import { localDayStart, normalizeSchedule, planNextSend } from "./schedule";
import type {
	CampaignInputRow,
	CampaignRecipientStatus,
	CampaignRecipientView,
	CampaignSettings,
	CampaignStatus,
	CampaignSummary,
	CreateCampaignInput,
} from "./types";

export const MAX_CAMPAIGN_RECIPIENTS = 10_000;
/** The cron runs every five minutes; messages due a little past the next run are queued now. */
const DISPATCH_HORIZON_MS = 6 * 60_000;
const MAX_DISPATCH_PER_RUN = 150;
/** Rows and characters of one insert. D1 allows 2 MB in a bound value and limits the queries of one request. */
const INSERT_ROWS = 1000;
const INSERT_CHARS = 400_000;
const EXTERNAL_INSERT_ROWS = 200;

export class CampaignError extends Error {
	constructor(public code: string, message: string, public status = 400) {
		super(message);
	}
}

function randomToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(24));
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function normalizeSettings(value: unknown, publicOrigin: string | null = null): CampaignSettings {
	const v = (value && typeof value === "object" ? value : {}) as Partial<CampaignSettings>;
	const columns = (v.columns && typeof v.columns === "object" ? v.columns : {}) as Partial<CampaignSettings["columns"]>;
	const col = (name: unknown) => (typeof name === "string" && name.trim() ? name : null);
	const stop = Number(v.stopAfterFailures);
	return {
		schedule: normalizeSchedule(v.schedule),
		columns: { email: col(columns.email) ?? "", name: col(columns.name), subject: col(columns.subject), body: col(columns.body) },
		trackOpens: v.trackOpens === true,
		unsubscribeLink: v.unsubscribeLink !== false,
		stopAfterFailures: Number.isFinite(stop) ? Math.min(100, Math.max(0, Math.round(stop))) : 5,
		design: normalizeDesign(v.design),
		publicOrigin: typeof v.publicOrigin === "string" ? v.publicOrigin : publicOrigin,
	};
}

function parseSettings(raw: string): CampaignSettings {
	try {
		return normalizeSettings(JSON.parse(raw));
	} catch {
		return normalizeSettings({});
	}
}

type CampaignRow = typeof campaigns.$inferSelect;

async function statusCounts(env: CloudflareEnv, campaignIds: string[]): Promise<Map<string, Record<CampaignRecipientStatus, number>>> {
	const result = new Map<string, Record<CampaignRecipientStatus, number>>();
	if (!campaignIds.length) return result;
	const rows = await getDb(env)
		.select({ campaignId: campaignRecipients.campaignId, status: campaignRecipients.status, count: sql<number>`count(*)` })
		.from(campaignRecipients)
		.where(inArray(campaignRecipients.campaignId, campaignIds))
		.groupBy(campaignRecipients.campaignId, campaignRecipients.status);
	for (const row of rows) {
		const counts = result.get(row.campaignId) ?? { pending: 0, queued: 0, sent: 0, failed: 0, skipped: 0, unsubscribed: 0 };
		counts[row.status as CampaignRecipientStatus] = Number(row.count);
		result.set(row.campaignId, counts);
	}
	return result;
}

function toSummary(row: CampaignRow, counts?: Record<CampaignRecipientStatus, number>): CampaignSummary {
	const c = counts ?? { pending: 0, queued: 0, sent: 0, failed: 0, skipped: 0, unsubscribed: 0 };
	return {
		id: row.id,
		name: row.name,
		status: row.status as CampaignStatus,
		mailboxId: row.mailboxId,
		fromAddress: row.fromAddress,
		subjectTemplate: row.subjectTemplate,
		bodyTemplate: row.bodyTemplate,
		settings: parseSettings(row.settings),
		total: row.total,
		sent: c.sent,
		failed: c.failed,
		skipped: c.skipped,
		queued: c.queued,
		pending: c.pending,
		unsubscribed: c.unsubscribed,
		nextSendAt: row.nextSendAt ? row.nextSendAt.toISOString() : null,
		pauseReason: row.pauseReason,
		createdAt: row.createdAt.toISOString(),
		startedAt: row.startedAt ? row.startedAt.toISOString() : null,
		finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
	};
}

export async function listCampaigns(env: CloudflareEnv, userId: string): Promise<CampaignSummary[]> {
	const rows = await getDb(env).select().from(campaigns).where(eq(campaigns.userId, userId)).orderBy(desc(campaigns.createdAt)).limit(200);
	const counts = await statusCounts(env, rows.map((r) => r.id));
	return rows.map((row) => toSummary(row, counts.get(row.id)));
}

async function ownedCampaign(env: CloudflareEnv, userId: string, id: string): Promise<CampaignRow> {
	const [row] = await getDb(env).select().from(campaigns).where(and(eq(campaigns.id, id), eq(campaigns.userId, userId))).limit(1);
	if (!row) throw new CampaignError("notFound", "Campaign not found", 404);
	return row;
}

export async function getCampaign(env: CloudflareEnv, userId: string, id: string): Promise<CampaignSummary> {
	let row = await ownedCampaign(env, userId, id);
	if (row.status === "running") row = await refreshRunning(env, row, new Date());
	return toSummary(row, (await statusCounts(env, [id])).get(id));
}

/**
 * Brings a running campaign's results up to date between cron runs: marks messages the
 * outbound queue has already sent or failed, and finishes the campaign once nothing is left.
 */
async function refreshRunning(env: CloudflareEnv, row: CampaignRow, now: Date): Promise<CampaignRow> {
	const db = getDb(env);
	await reconcile(env, row, parseSettings(row.settings), now);
	const [{ open }] = await db.select({ open: sql<number>`count(*)` }).from(campaignRecipients)
		.where(and(eq(campaignRecipients.campaignId, row.id), inArray(campaignRecipients.status, ["pending", "queued"])));
	if (Number(open) === 0) {
		await db.update(campaigns).set({ status: "completed", finishedAt: now, nextSendAt: null, updatedAt: now })
			.where(and(eq(campaigns.id, row.id), eq(campaigns.status, "running")));
	}
	const [fresh] = await db.select().from(campaigns).where(eq(campaigns.id, row.id)).limit(1);
	return fresh ?? row;
}

export async function listCampaignRecipients(
	env: CloudflareEnv,
	userId: string,
	id: string,
	options: { status?: CampaignRecipientStatus | null; offset?: number; limit?: number } = {},
): Promise<CampaignRecipientView[]> {
	await ownedCampaign(env, userId, id);
	const rows = await getDb(env)
		.select()
		.from(campaignRecipients)
		.where(and(eq(campaignRecipients.campaignId, id), ...(options.status ? [eq(campaignRecipients.status, options.status)] : [])))
		.orderBy(asc(campaignRecipients.position))
		.limit(Math.min(500, Math.max(1, options.limit ?? 100)))
		.offset(Math.max(0, options.offset ?? 0));
	return rows.map((r) => ({
		id: r.id,
		position: r.position,
		email: r.email,
		name: r.name,
		status: r.status as CampaignRecipientStatus,
		error: r.error,
		scheduledFor: r.scheduledFor ? r.scheduledFor.toISOString() : null,
		sentAt: r.sentAt ? r.sentAt.toISOString() : null,
		messageId: r.messageId,
	}));
}

/** Validates the spreadsheet rows: bad and repeated addresses are kept as skipped rows so the results list them. */
export function prepareRecipients(rows: CampaignInputRow[], columns: CampaignSettings["columns"]) {
	const seen = new Set<string>();
	return rows.slice(0, MAX_CAMPAIGN_RECIPIENTS).map((row, index) => {
		const email = cleanEmail(row[columns.email] ?? "");
		const name = columns.name ? (row[columns.name] ?? "").trim() || null : null;
		let error: string | null = null;
		if (!email) error = "No email address";
		else if (!isValidRecipientEmail(email)) error = "Not a valid email address";
		else if (seen.has(email)) error = "Repeated address";
		if (!error) seen.add(email);
		return { position: index + 1, email: email || (row[columns.email] ?? "").trim(), name, fields: row, error };
	});
}

type NewRecipient = { id: string; position: number; email: string; name: string | null; fields: string; status: "pending" | "skipped"; error: string | null; unsubscribeToken: string };

/** The rows split so that no part passes the row or character limit. A single large row gets its own part. */
export function chunkRecipients<T extends { fields: string }>(rows: T[], maxRows = INSERT_ROWS, maxChars = INSERT_CHARS): T[][] {
	const parts: T[][] = [];
	let chars = 0;
	for (const row of rows) {
		const part = parts.at(-1);
		if (!part || part.length >= maxRows || chars + row.fields.length > maxChars) {
			parts.push([row]);
			chars = row.fields.length;
		} else {
			part.push(row);
			chars += row.fields.length;
		}
	}
	return parts;
}

/**
 * The statements that store a campaign's recipients. On SQLite and D1 a whole part travels as one JSON value,
 * because D1 binds at most 100 values per statement: 10,000 rows are a few dozen queries instead of 1,000.
 */
function recipientInserts(db: ReturnType<typeof getDb>, campaignId: string, rows: NewRecipient[]) {
	if (schemaDialect() !== "sqlite") {
		return chunkRecipients(rows, EXTERNAL_INSERT_ROWS).map((part) => db.insert(campaignRecipients).values(part.map((row) => ({ campaignId, ...row }))));
	}
	// The selected values follow the order of the table's columns, which is how drizzle lists them.
	const empty: Record<string, null> = Object.fromEntries(Object.keys(getTableColumns(campaignRecipients)).map((key) => [key, null]));
	const columns = sql.join(Object.keys(empty).map((key) => sql`json_extract(value, ${sql.raw(`'$.${key}'`)})`), sql`, `);
	return chunkRecipients(rows).map((part) => db.insert(campaignRecipients)
		.select(sql`select ${columns} from json_each(${JSON.stringify(part.map((row) => ({ ...empty, campaignId, ...row })))})`));
}

export async function createCampaign(env: CloudflareEnv, userId: string, input: CreateCampaignInput, publicOrigin: string | null): Promise<CampaignSummary> {
	const name = input.name?.trim().slice(0, 200);
	if (!name) throw new CampaignError("nameRequired", "Give the campaign a name");
	const settings = normalizeSettings({ ...input.settings, publicOrigin }, publicOrigin);
	if (!settings.columns.email) throw new CampaignError("emailColumn", "Choose the column that holds the email addresses");
	if (!Array.isArray(input.rows) || !input.rows.length) throw new CampaignError("noRows", "The file has no rows");
	if (input.rows.length > MAX_CAMPAIGN_RECIPIENTS) throw new CampaignError("tooManyRows", `A campaign can have at most ${MAX_CAMPAIGN_RECIPIENTS.toLocaleString("en")} recipients`);
	const subject = (input.subjectTemplate ?? "").trim();
	const body = (input.bodyTemplate ?? "").trim();
	if (!subject && !settings.columns.subject) throw new CampaignError("subjectRequired", "Write a subject or choose a subject column");
	if (!body && !settings.columns.body) throw new CampaignError("bodyRequired", "Write a message or choose a message column");
	// Same check the composer uses: the account must be allowed to send as this address.
	const sender = await getAuthorizedSenderAddress(env, { userId, from: input.fromAddress, mailboxId: input.mailboxId })
		.catch((error: unknown) => { throw new CampaignError("sender", error instanceof Error ? error.message : "You cannot send from this address", 403); });

	const prepared = prepareRecipients(input.rows.map((row) => Object.fromEntries(Object.entries(row ?? {}).map(([k, v]) => [String(k).slice(0, 200), String(v ?? "").slice(0, 20_000)]))), settings.columns);
	const db = getDb(env);
	const id = newId("cmp");
	const now = new Date();
	const campaign = db.insert(campaigns).values({
		id,
		userId,
		mailboxId: sender.mailboxId,
		fromAddress: input.fromAddress,
		name,
		status: "draft",
		subjectTemplate: subject.slice(0, 998),
		bodyTemplate: body.slice(0, 100_000),
		settings: JSON.stringify(settings),
		total: prepared.length,
		skipped: prepared.filter((r) => r.error).length,
		createdAt: now,
		updatedAt: now,
	});
	const recipients = recipientInserts(db, id, prepared.map((r) => ({
		id: newId("cr"),
		position: r.position,
		email: r.email,
		name: r.name,
		fields: JSON.stringify(r.fields),
		status: r.error ? "skipped" as const : "pending" as const,
		error: r.error,
		unsubscribeToken: randomToken(),
	})));
	try {
		// One transaction: either the whole list is saved or nothing is.
		await db.batch([campaign, ...recipients] as never);
	} catch (error) {
		// A database driver without transactions can leave part of the list behind.
		await db.delete(campaigns).where(eq(campaigns.id, id)).catch(() => undefined);
		console.error("Campaign list not saved", error);
		throw new CampaignError("saveFailed", "The list could not be saved, so no campaign was created. Try again.", 500);
	}
	return getCampaign(env, userId, id);
}

export async function updateCampaign(
	env: CloudflareEnv,
	userId: string,
	id: string,
	patch: { name?: string; subjectTemplate?: string; bodyTemplate?: string; settings?: Partial<CampaignSettings> },
): Promise<CampaignSummary> {
	const row = await ownedCampaign(env, userId, id);
	if (row.status === "running" || row.status === "completed" || row.status === "cancelled") {
		throw new CampaignError("locked", "Pause the campaign before changing it", 409);
	}
	const current = parseSettings(row.settings);
	const subject = typeof patch.subjectTemplate === "string" ? patch.subjectTemplate.trim() : row.subjectTemplate;
	const body = typeof patch.bodyTemplate === "string" ? patch.bodyTemplate.trim() : row.bodyTemplate;
	if (!subject && !current.columns.subject) throw new CampaignError("subjectRequired", "Write a subject or choose a subject column");
	if (!body && !current.columns.body) throw new CampaignError("bodyRequired", "Write a message or choose a message column");
	const next = patch.settings ? normalizeSettings({ ...current, ...patch.settings, columns: current.columns, publicOrigin: current.publicOrigin }) : current;
	await getDb(env).update(campaigns).set({
		...(patch.name?.trim() ? { name: patch.name.trim().slice(0, 200) } : {}),
		subjectTemplate: subject.slice(0, 998),
		bodyTemplate: body.slice(0, 100_000),
		settings: JSON.stringify(next),
		// A changed plan is worked out again on the next run.
		nextSendAt: null,
		updatedAt: new Date(),
	}).where(eq(campaigns.id, id));
	return getCampaign(env, userId, id);
}

export async function setCampaignState(env: CloudflareEnv, userId: string, id: string, action: "start" | "pause" | "resume" | "cancel"): Promise<CampaignSummary> {
	const row = await ownedCampaign(env, userId, id);
	const db = getDb(env);
	const now = new Date();
	if (action === "start" || action === "resume") {
		if (row.status !== "draft" && row.status !== "paused") throw new CampaignError("state", "This campaign cannot be started", 409);
		await db.update(campaigns).set({ status: "running", pauseReason: null, consecutiveFailures: 0, nextSendAt: null, startedAt: row.startedAt ?? now, updatedAt: now }).where(eq(campaigns.id, id));
		await runCampaign(env, id, now);
	} else if (action === "pause") {
		if (row.status !== "running") throw new CampaignError("state", "Only a running campaign can be paused", 409);
		await db.update(campaigns).set({ status: "paused", pauseReason: null, updatedAt: now }).where(eq(campaigns.id, id));
		await unqueueWaiting(env, id);
	} else {
		if (row.status === "completed" || row.status === "cancelled") throw new CampaignError("state", "This campaign has already ended", 409);
		await db.update(campaigns).set({ status: "cancelled", nextSendAt: null, finishedAt: now, updatedAt: now }).where(eq(campaigns.id, id));
		await unqueueWaiting(env, id);
	}
	return getCampaign(env, userId, id);
}

/**
 * Takes back messages already handed to the outbound queue but not yet sent, so Pause and Cancel stop
 * mail at once. A job that is already sending is left to finish.
 */
async function unqueueWaiting(env: CloudflareEnv, campaignId: string): Promise<void> {
	const db = getDb(env);
	const waiting = await db
		.select({ id: campaignRecipients.id, messageId: campaignRecipients.messageId })
		.from(campaignRecipients)
		.where(and(eq(campaignRecipients.campaignId, campaignId), eq(campaignRecipients.status, "queued"), isNotNull(campaignRecipients.messageId)));
	for (const recipient of waiting) {
		await takeBackQueued(db, { id: recipient.id, messageId: recipient.messageId as string }, { status: "pending" }).catch(() => false);
	}
}

export async function deleteCampaign(env: CloudflareEnv, userId: string, id: string): Promise<void> {
	const row = await ownedCampaign(env, userId, id);
	if (row.status === "running") throw new CampaignError("locked", "Pause or cancel the campaign before deleting it", 409);
	await unqueueWaiting(env, id);
	await getDb(env).delete(campaigns).where(eq(campaigns.id, id));
}

function buildMessage(campaign: CampaignRow, settings: CampaignSettings, recipient: { fields: string; email: string; name: string | null; unsubscribeToken: string }, origin: string | null) {
	let row: Record<string, string> = {};
	try { row = JSON.parse(recipient.fields) as Record<string, string>; } catch { row = {}; }
	const subjectTemplate = settings.columns.subject && row[settings.columns.subject]?.trim() ? row[settings.columns.subject] : campaign.subjectTemplate;
	const bodyTemplate = settings.columns.body && row[settings.columns.body]?.trim() ? row[settings.columns.body] : campaign.bodyTemplate;
	const unsubscribeUrl = settings.unsubscribeLink && origin ? `${origin.replace(/\/$/, "")}/unsubscribe/${recipient.unsubscribeToken}` : null;
	const base = origin ? origin.replace(/\/$/, "") : null;
	const senderName = /^\s*"?([^"<]+?)"?\s*</.exec(campaign.fromAddress)?.[1]?.trim();
	const rendered = renderMessage(subjectTemplate, bodyTemplate, { email: recipient.email, name: recipient.name ?? "", ...row }, {
		unsubscribeUrl,
		footer: "Don't want these emails? Unsubscribe:",
		design: settings.design,
		logoUrl: base ? `${base}/api/branding/email-logo` : null,
		logoAlt: senderName || campaign.fromAddress.replace(/^.*<([^>]+)>.*$/, "$1").split("@")[1] || "Logo",
		unsubscribeLabel: "Unsubscribe",
	});
	const headers: Record<string, string> = {};
	if (unsubscribeUrl) {
		headers["List-Unsubscribe"] = `<${unsubscribeUrl}>`;
		headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
	}
	return { ...rendered, headers, unsubscribeUrl };
}

/** A preview of the message one recipient will get (the first valid row when none is named). */
export async function previewCampaign(env: CloudflareEnv, userId: string, id: string, position?: number) {
	const campaign = await ownedCampaign(env, userId, id);
	const settings = parseSettings(campaign.settings);
	const [recipient] = await getDb(env)
		.select()
		.from(campaignRecipients)
		.where(and(eq(campaignRecipients.campaignId, id), position ? eq(campaignRecipients.position, position) : inArray(campaignRecipients.status, ["pending", "queued", "sent"])))
		.orderBy(asc(campaignRecipients.position))
		.limit(1);
	if (!recipient) throw new CampaignError("noRows", "No recipient to preview", 404);
	// Previews and test sends get a dummy unsubscribe link: clicking the real one in your own
	// test email would unsubscribe this recipient.
	const message = buildMessage(campaign, settings, { ...recipient, unsubscribeToken: "preview" }, settings.publicOrigin ?? env.APP_URL ?? null);
	return { to: recipient.email, subject: message.subject, text: message.text, html: message.html };
}

/** Puts the test notice above the message, inside <body> for a designed email's full document. */
export function withTestNotice(html: string, notice: string): string {
	const banner = `<p style="margin:0;padding:10px 16px;background:#fff8e1;color:#5f4b00;font:13px/1.4 Arial,sans-serif;text-align:center">${notice}</p>`;
	return /<body[^>]*>/i.test(html) ? html.replace(/<body[^>]*>/i, (tag) => `${tag}${banner}`) : `${banner}${html}`;
}

/** Sends the first recipient's message to the campaign's own From address, marked as a test. */
export async function sendCampaignTest(env: CloudflareEnv, userId: string, id: string): Promise<{ to: string }> {
	const campaign = await ownedCampaign(env, userId, id);
	const preview = await previewCampaign(env, userId, id);
	const [mailbox] = await getDb(env).select({ localPart: mailboxes.localPart }).from(mailboxes).where(eq(mailboxes.id, campaign.mailboxId)).limit(1);
	if (!mailbox) throw new CampaignError("sender", "Mailbox not found", 404);
	const to = campaign.fromAddress.replace(/^.*<([^>]+)>.*$/, "$1");
	await sendEmail(env, {
		userId,
		mailboxId: campaign.mailboxId,
		from: campaign.fromAddress,
		to,
		subject: `[Test] ${preview.subject}`,
		text: `This is a test of "${campaign.name}" as ${preview.to} will receive it.\n\n${preview.text}`,
		html: withTestNotice(preview.html, `This is a test of "${campaign.name.replace(/[<>&"]/g, "")}" as ${preview.to} will receive it.`),
		skipBranding: parseSettings(campaign.settings).design.style === "designed",
	});
	return { to };
}

/** Moves queued recipients to sent or failed once their outbound job has finished. */
async function reconcile(env: CloudflareEnv, campaign: CampaignRow, settings: CampaignSettings, now: Date): Promise<{ paused: boolean }> {
	const db = getDb(env);
	const queued = await db
		.select({ id: campaignRecipients.id, messageId: campaignRecipients.messageId, scheduledFor: campaignRecipients.scheduledFor })
		.from(campaignRecipients)
		.where(and(eq(campaignRecipients.campaignId, campaign.id), eq(campaignRecipients.status, "queued"), lte(campaignRecipients.scheduledFor, now)))
		.orderBy(asc(campaignRecipients.scheduledFor))
		.limit(500);
	if (!queued.length) return { paused: false };
	const messageIds = queued.map((q) => q.messageId).filter((id): id is string => !!id);
	const byMessage = new Map<string | null, { status: string; error: string | null; updatedAt: Date }>();
	// D1 binds at most 100 values per statement.
	for (let i = 0; i < messageIds.length; i += 90) {
		const jobs = await db.select({ messageId: outboundJobs.messageId, status: outboundJobs.status, error: outboundJobs.error, updatedAt: outboundJobs.updatedAt }).from(outboundJobs).where(inArray(outboundJobs.messageId, messageIds.slice(i, i + 90)));
		for (const job of jobs) byMessage.set(job.messageId, job);
	}
	let sent = 0;
	let failed = 0;
	let streak = campaign.consecutiveFailures;
	// Each update only applies while the row is still queued, so the cron and a page view
	// reconciling at the same moment never count the same message twice.
	const settle = async (id: string, values: Partial<typeof campaignRecipients.$inferInsert>) =>
		(await db.update(campaignRecipients).set(values).where(and(eq(campaignRecipients.id, id), eq(campaignRecipients.status, "queued"))).returning({ id: campaignRecipients.id })).length > 0;
	for (const recipient of queued) {
		const job = recipient.messageId ? byMessage.get(recipient.messageId) : undefined;
		if (job?.status === "sent") {
			if (await settle(recipient.id, { status: "sent", sentAt: job.updatedAt })) {
				sent++;
				streak = 0;
			}
		} else if (job?.status === "failed") {
			if (await settle(recipient.id, { status: "failed", error: (job.error ?? "Send failed").slice(0, 500) })) {
				failed++;
				streak++;
			}
		} else if (!job && recipient.scheduledFor && now.getTime() - recipient.scheduledFor.getTime() > 60_000) {
			// The scheduled message was cancelled or deleted from the Scheduled folder.
			await settle(recipient.id, { status: "skipped", error: "Cancelled before sending" });
		}
	}
	if (!sent && !failed) return { paused: false };
	const pause = settings.stopAfterFailures > 0 && streak >= settings.stopAfterFailures && campaign.status === "running";
	await db.update(campaigns).set({
		sent: sql`${campaigns.sent} + ${sent}`,
		failed: sql`${campaigns.failed} + ${failed}`,
		consecutiveFailures: streak,
		...(pause ? { status: "paused" as const, pauseReason: `Paused after ${streak} failed sends in a row. Check the errors, then resume.` } : {}),
		updatedAt: now,
	}).where(eq(campaigns.id, campaign.id));
	if (pause) await unqueueWaiting(env, campaign.id);
	return { paused: pause };
}

/** Plans and queues the messages of one campaign that are due before the next cron run. */
export async function runCampaign(env: CloudflareEnv, campaignId: string, now: Date): Promise<void> {
	const db = getDb(env);
	let [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
	if (!campaign) return;
	const settings = parseSettings(campaign.settings);
	if ((await reconcile(env, campaign, settings, now)).paused) return;
	[campaign] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
	if (!campaign || campaign.status !== "running") return;

	const schedule = settings.schedule;
	const origin = settings.publicOrigin ?? env.APP_URL ?? null;
	// Messages already planned per local day (for the daily limit), and the last planned time (for the gap).
	const recent = await db
		.select({ scheduledFor: campaignRecipients.scheduledFor })
		.from(campaignRecipients)
		.where(and(eq(campaignRecipients.campaignId, campaignId), inArray(campaignRecipients.status, ["queued", "sent", "failed"]), gte(campaignRecipients.scheduledFor, new Date(now.getTime() - 26 * 3_600_000))));
	const perDay = new Map<number, number>();
	let previous: Date | null = null;
	for (const { scheduledFor } of recent) {
		if (!scheduledFor) continue;
		const day = localDayStart(scheduledFor, schedule.timeZone).getTime();
		perDay.set(day, (perDay.get(day) ?? 0) + 1);
		if (!previous || scheduledFor > previous) previous = scheduledFor;
	}
	const countOnDay = (dayStart: Date) => perDay.get(dayStart.getTime()) ?? 0;
	let planned = campaign.nextSendAt && campaign.nextSendAt.getTime() >= now.getTime()
		? campaign.nextSendAt
		: planNextSend(schedule, now, previous, countOnDay);
	const horizon = now.getTime() + DISPATCH_HORIZON_MS;
	const suppressed = new Set(
		(await db.select({ email: campaignSuppressions.email }).from(campaignSuppressions).where(eq(campaignSuppressions.userId, campaign.userId))).map((s) => s.email),
	);

	let dispatched = 0;
	let streak = campaign.consecutiveFailures;
	let failedNow = 0;
	while (planned.getTime() <= horizon && dispatched < MAX_DISPATCH_PER_RUN) {
		const [recipient] = await db
			.select()
			.from(campaignRecipients)
			.where(and(eq(campaignRecipients.campaignId, campaignId), eq(campaignRecipients.status, "pending")))
			.orderBy(asc(campaignRecipients.position))
			.limit(1);
		if (!recipient) break;
		if (suppressed.has(recipient.email.toLowerCase())) {
			await db.update(campaignRecipients).set({ status: "unsubscribed", error: "Unsubscribed earlier" }).where(and(eq(campaignRecipients.id, recipient.id), eq(campaignRecipients.status, "pending")));
			continue;
		}
		// Claim the row first, so two overlapping runs can never send the same message twice.
		const claimed = await db.update(campaignRecipients)
			.set({ status: "queued", scheduledFor: planned })
			.where(and(eq(campaignRecipients.id, recipient.id), eq(campaignRecipients.status, "pending")))
			.returning({ id: campaignRecipients.id });
		if (!claimed.length) continue;
		const message = buildMessage(campaign, settings, recipient, origin);
		try {
			if (!message.subject) throw new Error("The subject is empty for this row");
			const result = await sendEmail(env, {
				userId: campaign.userId,
				mailboxId: campaign.mailboxId,
				from: campaign.fromAddress,
				to: recipient.name ? `"${recipient.name.replace(/["\\\r\n]/g, "")}" <${recipient.email}>` : recipient.email,
				subject: message.subject,
				text: message.text,
				html: message.html,
				skipBranding: settings.design.style === "designed",
				headers: message.headers,
				trackOpens: settings.trackOpens,
				publicOrigin: origin ?? undefined,
				campaignRecipientId: recipient.id,
				scheduledAt: planned,
			});
			await db.update(campaignRecipients).set({ messageId: result.messageId }).where(eq(campaignRecipients.id, recipient.id));
		} catch (error) {
			await db.update(campaignRecipients)
				.set({ status: "failed", error: (error instanceof Error ? error.message : "Send failed").slice(0, 500) })
				.where(eq(campaignRecipients.id, recipient.id));
			failedNow++;
			streak++;
			if (settings.stopAfterFailures > 0 && streak >= settings.stopAfterFailures) break;
		}
		dispatched++;
		const day = localDayStart(planned, schedule.timeZone).getTime();
		perDay.set(day, (perDay.get(day) ?? 0) + 1);
		planned = planNextSend(schedule, now, planned, countOnDay);
	}

	const [{ pending }] = await db.select({ pending: sql<number>`count(*)` }).from(campaignRecipients)
		.where(and(eq(campaignRecipients.campaignId, campaignId), eq(campaignRecipients.status, "pending")));
	const [{ queued }] = await db.select({ queued: sql<number>`count(*)` }).from(campaignRecipients)
		.where(and(eq(campaignRecipients.campaignId, campaignId), eq(campaignRecipients.status, "queued")));
	const pause = settings.stopAfterFailures > 0 && streak >= settings.stopAfterFailures;
	const done = Number(pending) === 0 && Number(queued) === 0;
	await db.update(campaigns).set({
		failed: sql`${campaigns.failed} + ${failedNow}`,
		consecutiveFailures: streak,
		nextSendAt: Number(pending) > 0 ? planned : null,
		...(pause ? { status: "paused" as const, pauseReason: `Paused after ${streak} failed sends in a row. Check the errors, then resume.` } : {}),
		...(done && !pause ? { status: "completed" as const, finishedAt: now } : {}),
		updatedAt: now,
	}).where(eq(campaigns.id, campaignId));
}

/** Cron entry: every running campaign that has something due, or messages waiting to be confirmed. */
export async function runCampaignSends(env: CloudflareEnv, now: Date): Promise<void> {
	let due: { id: string }[];
	try {
		due = await getDb(env)
			.select({ id: campaigns.id })
			.from(campaigns)
			.where(eq(campaigns.status, "running"))
			.orderBy(asc(campaigns.nextSendAt))
			.limit(50);
	} catch (error) {
		// Before the migration is applied the table does not exist yet.
		console.error("Campaign sends skipped", error);
		return;
	}
	for (const { id } of due) {
		await runCampaign(env, id, now).catch((error) => console.error("Campaign run failed", { id, error }));
	}
}

/**
 * Public unsubscribe: records the address against the sending account and stops all campaign mail to it that
 * has not left yet, including emails already waiting in the outbound queue.
 */
export async function unsubscribeByToken(env: CloudflareEnv, token: string): Promise<{ email: string; from: string } | null> {
	if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
	const db = getDb(env);
	const [recipient] = await db
		.select({ email: campaignRecipients.email, userId: campaigns.userId, fromAddress: campaigns.fromAddress })
		.from(campaignRecipients)
		.innerJoin(campaigns, eq(campaignRecipients.campaignId, campaigns.id))
		.where(eq(campaignRecipients.unsubscribeToken, token))
		.limit(1);
	if (!recipient) return null;
	const email = recipient.email.toLowerCase();
	await db.insert(campaignSuppressions).values({ id: newId("sup"), userId: recipient.userId, email, reason: "unsubscribed", createdAt: new Date() }).onConflictDoNothing();
	const own = await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.userId, recipient.userId));
	// D1 binds at most 100 values per statement.
	for (let i = 0; i < own.length; i += 90) {
		const mine = and(inArray(campaignRecipients.campaignId, own.slice(i, i + 90).map((c) => c.id)), eq(campaignRecipients.email, recipient.email));
		await db.update(campaignRecipients).set({ status: "unsubscribed", error: "Unsubscribed" }).where(and(mine, eq(campaignRecipients.status, "pending")));
		const waiting = await db
			.select({ id: campaignRecipients.id, messageId: campaignRecipients.messageId })
			.from(campaignRecipients)
			.where(and(mine, eq(campaignRecipients.status, "queued"), isNotNull(campaignRecipients.messageId)));
		for (const item of waiting) {
			// An email that is already being sent stays "queued" and is counted as sent.
			await takeBackQueued(db, { id: item.id, messageId: item.messageId as string }, { status: "unsubscribed", error: "Unsubscribed" })
				.catch((error) => console.error("Queued campaign email not withdrawn", error));
		}
	}
	return { email: recipient.email, from: recipient.fromAddress };
}

export async function listSuppressions(env: CloudflareEnv, userId: string) {
	return getDb(env).select({ email: campaignSuppressions.email, reason: campaignSuppressions.reason, createdAt: campaignSuppressions.createdAt })
		.from(campaignSuppressions).where(eq(campaignSuppressions.userId, userId)).orderBy(desc(campaignSuppressions.createdAt)).limit(5000);
}

function csvCell(value: string | null | undefined): string {
	const v = value ?? "";
	return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, "\"\"")}"` : v;
}

/** The results as CSV: one line per row of the uploaded file, with its outcome. */
export async function exportCampaignCsv(env: CloudflareEnv, userId: string, id: string): Promise<string> {
	await ownedCampaign(env, userId, id);
	const rows = await getDb(env).select().from(campaignRecipients).where(eq(campaignRecipients.campaignId, id)).orderBy(asc(campaignRecipients.position));
	const lines = ["Row,Email,Name,Status,Scheduled for,Sent at,Error"];
	for (const r of rows) {
		lines.push([String(r.position), r.email, r.name, r.status, r.scheduledFor?.toISOString(), r.sentAt?.toISOString(), r.error].map(csvCell).join(","));
	}
	return lines.join("\r\n") + "\r\n";
}
