import { z } from "zod";
import { getDb } from "@/db";
import { domains } from "@/db/schema";
import { getEnv } from "@/lib/cloudflare";
import { requireSessionUser } from "@/lib/api/auth";
import { isPrimaryAdmin } from "@/lib/auth/admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getOverflowSettings, getUsage, hasKeys, normalizeOverflow, saveOverflowSettings, usageDay, type SendingOverflowSettings } from "@/lib/email/overflow";
import { checkOverflowKey, OVERFLOW_PROVIDER_IDS, type OverflowProviderId } from "@/lib/email/overflow-senders";
import { runOverflowSetup } from "@/lib/email/overflow-domains";

const providerSchema = z.object({
	id: z.enum(OVERFLOW_PROVIDER_IDS),
	enabled: z.boolean(),
	dailyLimit: z.number().int().min(0).max(1_000_000),
	/** Left out by older screens: the saved monthly limit is kept. */
	monthlyLimit: z.number().int().min(0).max(1_000_000).optional(),
	/** A new key; leave out to keep the saved one. */
	apiKey: z.string().trim().max(500).optional(),
	secretKey: z.string().trim().max(500).optional(),
	/** Forget the saved keys. */
	clearKeys: z.boolean().optional(),
});

const schema = z.object({
	enabled: z.boolean(),
	primaryDailyLimit: z.number().int().min(0).max(1_000_000),
	providers: z.array(providerSchema).max(OVERFLOW_PROVIDER_IDS.length),
});

const PROVIDER_NAMES: Record<OverflowProviderId, string> = { mailjet: "Mailjet", brevo: "Brevo", smtp2go: "SMTP2GO", mailtrap: "Mailtrap", mailgun: "Mailgun", maileroo: "Maileroo" };

async function authorize(request: Request, mutation: boolean) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return { env, error: auth.error };
	if (!isPrimaryAdmin(auth.user)) return { env, error: Response.json({ error: "Only the primary administrator can manage sending services" }, { status: 403 }) };
	if (mutation && !hasValidSessionMutationOrigin(request)) return { env, error: Response.json({ error: "Invalid origin" }, { status: 403 }) };
	return { env, error: null };
}

/** The settings without the keys themselves: only whether each is saved and its last four characters. */
async function view(env: CloudflareEnv, settings?: SendingOverflowSettings) {
	const current = settings ?? (await getOverflowSettings(env));
	const domainProviders = await getDb(env).select({ provider: domains.sendingProvider }).from(domains);
	return {
		enabled: current.enabled,
		primaryDailyLimit: current.primaryDailyLimit,
		primaryProviders: [...new Set(domainProviders.map((row) => row.provider).filter((provider) => provider && provider !== "none"))],
		providers: current.providers.map((provider) => ({
			id: provider.id,
			enabled: provider.enabled,
			dailyLimit: provider.dailyLimit,
			monthlyLimit: provider.monthlyLimit,
			configured: hasKeys(provider),
			keyEnding: provider.apiKey ? provider.apiKey.slice(-4) : null,
			setup: provider.setup ?? null,
		})),
		day: usageDay(),
		usage: await getUsage(env).catch(() => ({})),
	};
}

export async function GET(request: Request) {
	const access = await authorize(request, false);
	if (access.error) return access.error;
	return Response.json(await view(access.env), { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
	const access = await authorize(request, true);
	if (access.error) return access.error;
	const parsed = schema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return Response.json({ error: "Check the sending limits and try again" }, { status: 400 });
	const saved = await getOverflowSettings(access.env);
	const providers: SendingOverflowSettings["providers"] = [];
	const newKeys: OverflowProviderId[] = [];
	for (const input of parsed.data.providers) {
		const previous = saved.providers.find((provider) => provider.id === input.id);
		let apiKey = input.clearKeys ? "" : previous?.apiKey ?? "";
		let secretKey = input.clearKeys ? "" : previous?.secretKey ?? "";
		const name = PROVIDER_NAMES[input.id];
		if (input.apiKey || input.secretKey) {
			apiKey = input.apiKey || apiKey;
			secretKey = input.id === "mailjet" ? input.secretKey || secretKey : "";
			if (input.id === "mailjet" && (!apiKey || !secretKey)) {
				return Response.json({ error: "Mailjet needs both the API key and the secret key" }, { status: 400 });
			}
			const valid = await checkOverflowKey(input.id, { apiKey, secretKey });
			if (valid === null) return Response.json({ error: `Could not reach ${name} to check the key` }, { status: 502 });
			if (!valid) return Response.json({ error: `${name} rejected this key` }, { status: 400 });
			newKeys.push(input.id);
		}
		const keyChanged = newKeys.includes(input.id) || input.clearKeys;
		providers.push({
			id: input.id,
			// A key just pasted switches its service on: pasting it is the whole setup.
			enabled: newKeys.includes(input.id) ? true : input.enabled,
			dailyLimit: input.dailyLimit,
			monthlyLimit: input.monthlyLimit ?? previous?.monthlyLimit ?? 0,
			apiKey,
			...(!keyChanged && previous?.region ? { region: previous.region } : {}),
			...(input.id === "mailjet" ? { secretKey } : {}),
			...(!keyChanged && previous?.setup ? { setup: previous.setup } : {}),
		});
	}
	const next = normalizeOverflow({ enabled: parsed.data.enabled || newKeys.length > 0, primaryDailyLimit: parsed.data.primaryDailyLimit, providers });
	await saveOverflowSettings(access.env, next);
	// Register the domains with the new services and publish their DNS records right away.
	const finished = newKeys.length ? await runOverflowSetup(access.env, newKeys).catch(() => next) : next;
	return Response.json(await view(access.env, finished), { headers: { "Cache-Control": "no-store" } });
}

/** "Check again": repeats the automatic domain setup for one service. */
export async function POST(request: Request) {
	const access = await authorize(request, true);
	if (access.error) return access.error;
	const parsed = z.object({ id: z.enum(OVERFLOW_PROVIDER_IDS) }).safeParse(await request.json().catch(() => null));
	if (!parsed.success) return Response.json({ error: "Choose a service to check" }, { status: 400 });
	const settings = await runOverflowSetup(access.env, [parsed.data.id]);
	return Response.json(await view(access.env, settings), { headers: { "Cache-Control": "no-store" } });
}
