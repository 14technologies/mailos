import type { McpServer } from "@modelcontextprotocol/server";
import type { McpPrincipal } from "./types";

type Register = (name: string, config: unknown, callback: (...args: unknown[]) => unknown) => unknown;

/** The arguments worth tracing. Subjects, bodies, addresses and search words stay out of the log. */
const LOGGED_ARGUMENTS = ["mailboxId", "draftId", "messageId", "emailId", "campaignId", "approvalId", "eventId", "action", "id"] as const;

/** Every tool registered on this server afterwards writes one line to the server log each time it is called. */
export function auditTools(server: McpServer, principal: McpPrincipal) {
	const register = server.registerTool.bind(server) as unknown as Register;
	(server as unknown as { registerTool: Register }).registerTool = (name, config, callback) => register(name, config, (...args) => {
		const input = (args[0] ?? {}) as Record<string, unknown>;
		const detail = Object.fromEntries(LOGGED_ARGUMENTS.filter((key) => typeof input[key] === "string").map((key) => [key, (input[key] as string).slice(0, 200)]));
		console.info(JSON.stringify({ audit: "mcp", tool: name, userId: principal.user.id, keyId: principal.keyId, ...detail }));
		return callback(...args);
	});
}
