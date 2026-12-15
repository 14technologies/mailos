import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { appSettings, sendingProviderUsage } from "@/db/schema";
import { ProviderQuotaError, sendWithBrevo, sendWithMailjet, type OverflowProviderId } from "@/lib/email/overflow-senders";
import type { DomainSetupStatus } from "@/lib/email/overflow-domains";

/**
 * Overflow sending: each domain sends through its own provider (Resend, Cloudflare or SES) until that
 * provider's daily limit, then the mail moves on to Mailjet and Brevo in the order the administrator set.
 * Each provider's count for the UTC day lives in `sending_provider_usage`; a provider that reports its
 * quota as used up is skipped for the rest of the day.
 */

export type OverflowProvider = {
	id: OverflowProviderId;
	enabled: boolean;
	apiKey: string;
	/** Mailjet only: the secret key that pairs with the API key. */
	secretKey?: string;
	/** Emails a day to send through this provider before moving on; 0 means no limit of MailOS's own. */
	dailyLimit: number;
	/** The last automatic domain setup: which sending domains the service accepts (see overflow-domains.ts). */
	setup?: OverflowSetup;
};

export type OverflowSetup = {
	/** When the key was saved and setup began; checks stop a few days later. */
	startedAt: string;
	checkedAt: string;
	domains: DomainSetupStatus[];
};

export type SendingOverflowSettings = {
	enabled: boolean;
	/** Emails a day for each domain's own provider (Resend's free plan allows 100). 0 means no limit. */
	primaryDailyLimit: number;
	/** In the order they are tried. */
	providers: OverflowProvider[];
};

export const OVERFLOW_DEFAULT_LIMITS: Record<OverflowProviderId, number> = { mailjet: 200, brevo: 300 };
export const PRIMARY_DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1_000_000;

export const DEFAULT_OVERFLOW: SendingOverflowSettings = {
	enabled: false,
	primaryDailyLimit: PRIMARY_DEFAULT_LIMIT,
	providers: [
		{ id: "mailjet", enabled: false, apiKey: "", secretKey: "", dailyLimit: OVERFLOW_DEFAULT_LIMITS.mailjet },
		{ id: "brevo", enabled: false, apiKey: "", dailyLimit: OVERFLOW_DEFAULT_LIMITS.brevo },
	],
};

function limit(value: unknown, fallback: number): number {
	const number = typeof value === "number" ? value : Number(value);
	return Number.isFinite(number) && number >= 0 ? Math.min(Math.floor(number), MAX_LIMIT) : fallback;
}

export function normalizeOverflow(value: unknown): SendingOverflowSettings {
	const input = (value && typeof value === "object" ? value : {}) as Partial<SendingOverflowSettings>;
	const given = Array.isArray(input.providers) ? input.providers : [];
	const providers: OverflowProvider[] = [];
	for (const item of given) {
		if (!item || (item.id !== "mailjet" && item.id !== "brevo") || providers.some((p) => p.id === item.id)) continue;
		providers.push({
			id: item.id,
			enabled: item.enabled === true,
			apiKey: typeof item.apiKey === "string" ? item.apiKey.trim().slice(0, 500) : "",
			...(item.id === "mailjet" ? { secretKey: typeof item.secretKey === "string" ? item.secretKey.trim().slice(0, 500) : "" } : {}),
			dailyLimit: limit(item.dailyLimit, OVERFLOW_DEFAULT_LIMITS[item.id]),
			...(normalizeSetup(item.setup) ? { setup: normalizeSetup(item.setup) } : {}),
		});
	}
	for (const fallback of DEFAULT_OVERFLOW.providers) {
		if (!providers.some((p) => p.id === fallback.id)) providers.push({ ...fallback });
	}
	return {
		enabled: input.enabled === true,
		primaryDailyLimit: limit(input.primaryDailyLimit, PRIMARY_DEFAULT_LIMIT),
		providers,
	};
}

function normalizeSetup(value: unknown): OverflowSetup | undefined {
	if (!value || typeof value !== "object") return undefined;
	const setup = value as Partial<OverflowSetup>;
	if (typeof setup.checkedAt !== "string" || !Array.isArray(setup.domains)) return undefined;
	return {
		startedAt: typeof setup.startedAt === "string" ? setup.startedAt : setup.checkedAt,
		checkedAt: setup.checkedAt,
		domains: setup.domains.filter((d) => d && typeof d.domain === "string").slice(0, 100).map((d) => ({
			domain: d.domain,
			ready: d.ready === true,
			dnsManaged: d.dnsManaged !== false,
			records: Array.isArray(d.records) ? d.records.slice(0, 10) : [],
			...(typeof d.error === "string" ? { error: d.error.slice(0, 300) } : {}),
		})),
	};
}

/** Whether a service can send for this domain: set up and accepted, or not checked by MailOS. */
export function readyFor(provider: OverflowProvider, domain: string): boolean {
	const status = provider.setup?.domains.find((d) => d.domain === domain.toLowerCase());
	return !status || status.ready;
}

export function hasKeys(provider: OverflowProvider): boolean {
	return !!provider.apiKey && (provider.id !== "mailjet" || !!provider.secretKey);
}

/** Providers that can take mail, in order. */
export function activeOverflowProviders(settings: SendingOverflowSettings): OverflowProvider[] {
	return settings.enabled ? settings.providers.filter((p) => p.enabled && hasKeys(p)) : [];
}

export async function getOverflowSettings(env: CloudflareEnv): Promise<SendingOverflowSettings> {
	const [row] = await getDb(env)
		.select({ value: appSettings.sendingOverflow })
		.from(appSettings)
		.where(eq(appSettings.id, "default"))
		.limit(1);
	if (!row?.value) return normalizeOverflow(null);
	try {
		return normalizeOverflow(JSON.parse(row.value));
	} catch {
		return normalizeOverflow(null);
	}
}

export async function saveOverflowSettings(env: CloudflareEnv, settings: SendingOverflowSettings): Promise<void> {
	const values = { sendingOverflow: JSON.stringify(normalizeOverflow(settings)), updatedAt: new Date() };
	await getDb(env).insert(appSettings).values({ id: "default", ...values }).onConflictDoUpdate({ target: appSettings.id, set: values });
}

/** Today in UTC, YYYY-MM-DD; free plans reset their daily count on a fixed clock, close enough to this. */
export function usageDay(now = new Date()): string {
	return now.toISOString().slice(0, 10);
}

/**
 * When daily counts start again: just after the next UTC midnight, spread over half an hour so
 * a day's worth of held mail does not all leave in the same minute.
 */
export function nextUsageReset(now = new Date(), spreadMs = Math.floor(Math.random() * 30 * 60_000)): Date {
	const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
	return new Date(midnight + 5 * 60_000 + spreadMs);
}

/** Every sending service is at its daily limit, so the mail should wait for the counts to reset. */
export function isDailyLimitError(error: unknown): boolean {
	return error instanceof AllProvidersFullError || error instanceof ProviderQuotaError;
}

export type ProviderUsage = { sent: number; exhausted: boolean };

export async function getUsage(env: CloudflareEnv, day = usageDay()): Promise<Record<string, ProviderUsage>> {
	const rows = await getDb(env)
		.select({ provider: sendingProviderUsage.provider, sent: sendingProviderUsage.sent, exhaustedAt: sendingProviderUsage.exhaustedAt })
		.from(sendingProviderUsage)
		.where(eq(sendingProviderUsage.day, day));
	return Object.fromEntries(rows.map((row) => [row.provider, { sent: Number(row.sent) || 0, exhausted: !!row.exhaustedAt }]));
}

async function ensureRow(env: CloudflareEnv, provider: string, day: string) {
	await getDb(env)
		.insert(sendingProviderUsage)
		.values({ id: `${provider}:${day}`, provider, day, sent: 0, updatedAt: new Date() })
		.onConflictDoNothing();
}

export async function recordSent(env: CloudflareEnv, provider: string, count: number, day = usageDay()): Promise<void> {
	await ensureRow(env, provider, day);
	await getDb(env)
		.update(sendingProviderUsage)
		.set({ sent: sql`${sendingProviderUsage.sent} + ${count}`, updatedAt: new Date() })
		.where(eq(sendingProviderUsage.id, `${provider}:${day}`));
}

export async function markExhausted(env: CloudflareEnv, provider: string, day = usageDay()): Promise<void> {
	await ensureRow(env, provider, day);
	await getDb(env)
		.update(sendingProviderUsage)
		.set({ exhaustedAt: new Date(), updatedAt: new Date() })
		.where(eq(sendingProviderUsage.id, `${provider}:${day}`));
}

/** Free plans count every recipient as one email. */
export function recipientCount(message: { to: string[]; cc?: string[]; bcc?: string[] }): number {
	return Math.max(1, message.to.length + (message.cc?.length ?? 0) + (message.bcc?.length ?? 0));
}

/** Whether a provider still has room for `count` more emails today. */
export function hasRoom(usage: ProviderUsage | undefined, dailyLimit: number, count: number): boolean {
	if (usage?.exhausted) return false;
	if (!dailyLimit) return true;
	return (usage?.sent ?? 0) + count <= dailyLimit;
}

export type OverflowAttempt = {
	/** The usage key: the domain's provider ("resend", "cloudflare", "ses") or an overflow provider id. */
	key: string;
	dailyLimit: number;
	send: () => Promise<{ messageId: string }>;
};

export class AllProvidersFullError extends Error {
	constructor(message = "Today's sending limit is reached on every sending service. Sending resumes tomorrow (UTC).") {
		super(message);
		this.name = "AllProvidersFullError";
	}
}

/**
 * Tries each attempt in order, skipping providers that are at their daily limit, and moving on when a
 * provider reports its quota is used up. Other errors from the domain's own provider are thrown as they
 * are (so a bad address is not retried everywhere); an overflow provider's error moves the mail on.
 */
export async function runOverflow(
	env: CloudflareEnv,
	attempts: OverflowAttempt[],
	count: number,
): Promise<{ messageId: string; provider: string }> {
	const usage = await getUsage(env).catch(() => ({} as Record<string, ProviderUsage>));
	let lastError: unknown = null;
	for (const [index, attempt] of attempts.entries()) {
		if (!hasRoom(usage[attempt.key], attempt.dailyLimit, count)) continue;
		try {
			const result = await attempt.send();
			await recordSent(env, attempt.key, count).catch((error) => console.error("Sending usage not recorded", error));
			return { ...result, provider: attempt.key };
		} catch (error) {
			lastError = error;
			if (error instanceof ProviderQuotaError || isQuotaMessage(error)) {
				await markExhausted(env, attempt.key).catch(() => undefined);
				continue;
			}
			if (index === 0) throw error;
			console.error(`Overflow provider ${attempt.key} failed`, error);
		}
	}
	if (lastError && !(lastError instanceof ProviderQuotaError) && !isQuotaMessage(lastError)) throw lastError;
	throw new AllProvidersFullError();
}

function isQuotaMessage(error: unknown): boolean {
	return error instanceof Error && /quota_exceeded|sending quota|reached your .*quota|daily sending limit|sending quota exceeded/i.test(error.message);
}

export async function sendOverflowProvider(
	provider: OverflowProvider,
	message: Parameters<typeof sendWithBrevo>[1],
	messageId: string,
): Promise<{ messageId: string }> {
	if (provider.id === "mailjet") return sendWithMailjet({ apiKey: provider.apiKey, secretKey: provider.secretKey ?? "" }, message, messageId);
	return sendWithBrevo(provider.apiKey, message, messageId);
}
