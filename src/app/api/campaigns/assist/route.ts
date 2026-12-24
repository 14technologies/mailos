import { generateText } from "ai";
import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/auth";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getEnv } from "@/lib/cloudflare";
import { allowAgentRequest } from "@/lib/agent/rate-limit";
import { getAgentEnabled } from "@/lib/agent/provider";
import { getAgentModel } from "@/lib/agent/model";
import { agentProviderErrorMessage } from "@/lib/agent/errors";
import { recordAiUsage } from "@/lib/ai/usage";
import { campaignAssistPrompt, campaignAssistSystemPrompt, normalizeAssistInput, parseCampaignAssistResult } from "@/lib/campaigns/assist";

/**
 * Writes a campaign's subject, message and (for designed emails) heading, preview text and button
 * from a one-line brief, using the organization's own AI provider. Nothing is saved or sent here:
 * the sender sees the result in the form and edits it before starting the campaign.
 */
export async function POST(request: Request) {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	if (!await allowAgentRequest(env, `assist:${user.id}`)) return NextResponse.json({ error: "Too many AI requests. Wait a minute and try again." }, { status: 429 });
	const input = normalizeAssistInput(await request.json().catch(() => null));
	if (!input) return NextResponse.json({ error: "Describe the campaign in a few words" }, { status: 400 });
	if (!await getAgentEnabled(env)) return NextResponse.json({ error: "AI is turned off", code: "AI_DISABLED" }, { status: 503 });
	const selection = await getAgentModel(env);
	if (!selection) return NextResponse.json({ error: "AI is not set up", code: "AI_DISABLED" }, { status: 503 });
	try {
		const generated = await generateText({
			model: selection.model,
			system: campaignAssistSystemPrompt(),
			prompt: campaignAssistPrompt(input),
			maxOutputTokens: 1200,
			onStepFinish: async ({ usage }) => { await recordAiUsage({ env, details: selection, usage, source: "campaign_assist" }); },
		});
		const result = parseCampaignAssistResult(generated.text, input.columns);
		if (!result) return NextResponse.json({ error: "The AI answer couldn't be used. Try again or reword the brief." }, { status: 502 });
		return NextResponse.json({ result }, { headers: { "Cache-Control": "no-store" } });
	} catch (cause) {
		return NextResponse.json({ error: agentProviderErrorMessage(cause) }, { status: 502 });
	}
}
