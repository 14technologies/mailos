import type { McpServer } from "@modelcontextprotocol/server";

/**
 * A readable title and safety hints for every tool, as the Claude and ChatGPT app directories require:
 * read-only tools never change anything; destructive ones can send mail, delete or move it to Trash,
 * or change settings, so AI apps ask the person before calling them.
 */
type Label = { title: string; readOnly?: boolean; destructive?: boolean; openWorld?: boolean; idempotent?: boolean };

const read = (title: string): Label => ({ title, readOnly: true, idempotent: true });
const change = (title: string, extra: Partial<Label> = {}): Label => ({ title, destructive: false, ...extra });
const risky = (title: string, extra: Partial<Label> = {}): Label => ({ title, destructive: true, ...extra });

export const TOOL_LABELS: Record<string, Label> = {
	list_mailboxes: read("List mailboxes"),
	list_emails: read("List emails"),
	get_email: read("Read an email"),
	get_thread: read("Read a conversation"),
	search_emails: read("Search emails"),
	get_scheduled_send: read("Check a scheduled email"),
	get_send_request: read("Check a send request"),
	list_campaigns: read("List campaigns"),
	get_campaign: read("Read a campaign"),
	get_schedule: read("Read the calendar"),
	search_events: read("Search calendar events"),
	get_event: read("Read a calendar event"),
	find_free_time: read("Find free time"),
	get_calendars: read("List calendars"),
	draft_email: change("Write a draft"),
	draft_reply: change("Draft a reply"),
	update_draft: change("Edit a draft"),
	request_send: change("Ask the person to send a draft"),
	mark_email_read: change("Mark as read or unread", { idempotent: true }),
	cancel_scheduled_send: change("Cancel a scheduled email"),
	reschedule_send: change("Change when an email is sent"),
	create_event: change("Add a calendar event"),
	send_campaign_test: change("Send a campaign test to yourself"),
	move_email: risky("Move an email (Archive, Spam or Trash)"),
	move_emails: risky("Move several emails (Archive, Spam or Trash)"),
	discard_draft: risky("Delete a draft"),
	update_events: risky("Change calendar events", { openWorld: true }),
	delete_events: risky("Delete calendar events", { openWorld: true }),
	send_email: risky("Send an email", { openWorld: true }),
	send_draft: risky("Send a draft", { openWorld: true }),
	create_campaign: risky("Create a bulk campaign", { openWorld: true }),
	control_campaign: risky("Start, pause or cancel a campaign", { openWorld: true }),
	manage_domains: risky("Manage domains"),
	manage_accounts: risky("Manage accounts"),
	manage_mailboxes: risky("Manage mailboxes"),
	manage_storage: risky("Manage storage"),
};

type ToolConfig = { title?: string; annotations?: Record<string, unknown> } & Record<string, unknown>;

/** Every tool registered on this server afterwards gets its title and hints from the table above. */
export function labelTools(server: McpServer) {
	const register = server.registerTool.bind(server) as (name: string, config: ToolConfig, callback: unknown) => unknown;
	(server as unknown as { registerTool: typeof register }).registerTool = (name, config, callback) => {
		const label = TOOL_LABELS[name];
		if (!label) throw new Error(`MCP tool ${name} has no title or safety hints in tool-labels.ts`);
		const readOnly = label.readOnly === true;
		return register(name, {
			...config,
			title: label.title,
			annotations: {
				...config.annotations,
				title: label.title,
				readOnlyHint: readOnly,
				destructiveHint: readOnly ? false : label.destructive === true,
				idempotentHint: label.idempotent === true,
				openWorldHint: label.openWorld === true,
			},
		}, callback);
	};
}
