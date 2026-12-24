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
import { getMessageThreadForUser } from "@/lib/email/thread-view";
import {
	normalizeThreadAssistInput,
	parseThreadDraft,
	parseThreadReplies,
	parseThreadSummary,
	threadAssistMessages,
	threadAssistPrompt,
	threadAssistSystemPrompt,
} from "@/lib/ai/thread-assist";

/**
 * AI help on the conversation this message belongs to: a summary, three short replies, or a full
 * reply from the person's instruction. Uses the organization's own AI provider; nothing is saved
 * or sent here, the person edits the text in the composer before sending.
 */
export async function POST(request: Request, { params }: { params: Promise<{ messageId: string }> }) {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	if (!await allowAgentRequest(env, `assist:${user.id}`)) return NextResponse.json({ error: "Too many AI requests. Wait a minute and try again." }, { status: 429 });
	const input = normalizeThreadAssistInput(await request.json().catch(() => null));
	if (!input) return NextResponse.json({ error: "Say what the reply should say" }, { status: 400 });
	const { messageId } = await params;
	const thread = await getMessageThreadForUser(env, user, messageId);
	if (!thread?.messages.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
	if (!await getAgentEnabled(env)) return NextResponse.json({ error: "AI is turned off", code: "AI_DISABLED" }, { status: 503 });
	const selection = await getAgentModel(env);
	if (!selection) return NextResponse.json({ error: "AI is not set up", code: "AI_DISABLED" }, { status: 503 });

	const messages = threadAssistMessages(thread.messages);
	const subject = thread.messages[thread.messages.length - 1]?.subject ?? "";
	try {
		const generated = await generateText({
			model: selection.model,
			system: threadAssistSystemPrompt(input),
			prompt: threadAssistPrompt(input, messages, subject),
			maxOutputTokens: input.kind === "draft" ? 1500 : 700,
			onStepFinish: async ({ usage }) => { await recordAiUsage({ env, details: selection, usage, source: `thread_${input.kind}` }); },
		});
		const headers = { "Cache-Control": "no-store" };
		const unusable = NextResponse.json({ error: "The AI answer couldn't be used. Try again." }, { status: 502 });
		if (input.kind === "summary") {
			const summary = parseThreadSummary(generated.text);
			return summary ? NextResponse.json({ summary }, { headers }) : unusable;
		}
		if (input.kind === "replies") {
			const replies = parseThreadReplies(generated.text);
			return replies ? NextResponse.json({ replies }, { headers }) : unusable;
		}
		const body = parseThreadDraft(generated.text);
		return body ? NextResponse.json({ body }, { headers }) : unusable;
	} catch (cause) {
		return NextResponse.json({ error: agentProviderErrorMessage(cause) }, { status: 502 });
	}
}
