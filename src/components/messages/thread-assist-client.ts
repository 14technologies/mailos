import { authFetch } from "@/lib/auth/client";
import type { ThreadSummary, ThreadAssistTone } from "@/lib/ai/thread-assist";

type AssistRequest =
	| { kind: "summary"; language: string }
	| { kind: "replies"; language: string }
	| { kind: "draft"; language: string; instruction: string; tone: ThreadAssistTone };

type AssistResponse = { summary?: ThreadSummary; replies?: string[]; body?: string; error?: string };

/** Ask the AI about one conversation. Throws with the server's message when it can't help. */
export async function requestThreadAssist(messageId: string, request: AssistRequest): Promise<AssistResponse> {
	const response = await authFetch(`/api/messages/${encodeURIComponent(messageId)}/assist`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(request),
	});
	const data = await response.json().catch(() => ({})) as AssistResponse;
	if (!response.ok) throw new Error(data.error || "AI request failed");
	return data;
}
