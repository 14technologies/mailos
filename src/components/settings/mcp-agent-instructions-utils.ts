import type { McpAgentInstructionsProps } from "./mcp-agent-instructions-types";

/** Says what this key can really do, so the assistant neither asks for a review it does not need nor promises one that will not happen. */
function mailInstructions(scopes: string[], mailboxes: { id: string; address: string }[]): string {
	const has = (scope: string) => scopes.includes(scope);
	return [
		"Use only the tools and mailbox IDs you get from this server.",
		mailboxes.length ? `Mailbox IDs: ${mailboxes.map((mailbox) => `${mailbox.address} = ${mailbox.id}`).join(", ")}.` : "",
		has("mcp:calendar-write") ? "New calendar events are saved immediately. Changes to events and deletions wait until I approve them in MailOS." : "",
		has("mcp:send") ? "Email you send with this key goes out immediately, without a review in MailOS. Send only when I ask you to send that email." : "",
		has("mcp:campaigns") ? "A bulk campaign you start with this key sends real email to every recipient. Start one only when I ask, and only for people who agreed to hear from me." : "",
		!has("mcp:send") && has("mcp:request-send") ? "You cannot send an email yourself: ask for a review, and I confirm it in MailOS." : "",
		!has("mcp:send") && !has("mcp:campaigns") && !has("mcp:request-send") ? "This key cannot send email." : "",
	].filter(Boolean).join(" ");
}

export function buildMcpAgentPrompt(origin: string, { mode, apiKey, scopes = [], mailboxes = [] }: McpAgentInstructionsProps): string {
	const serverUrl = `${origin || "https://your-mailos-domain"}/mcp`;
	const instructions = mode === "mail"
		? mailInstructions(scopes, mailboxes)
		: "Use only the admin management tools and permissions exposed by this key. This key cannot read or send mail.";

	return `Connect to my MailOS MCP server using these settings:\nServer URL: ${serverUrl}\nTransport: Streamable HTTP\nAuthorization header: Bearer ${apiKey}\n\n${instructions}\nDo not print the API key in your replies or logs. If you cannot configure the MCP connection directly, tell me which settings to enter in my client.`;
}
