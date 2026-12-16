import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// The Claude and ChatGPT app directories reject servers whose tools lack a title and safety hints.
const project = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(project, path), "utf8");
const labels = read("src/lib/mcp/tool-labels.ts");
const labelled = new Map([...labels.matchAll(/^\t([a-z_]+): (read|change|risky)\(/gm)].map((m) => [m[1], m[2]]));
const keys = (path, name) => [...read(path).match(new RegExp(`${name} = \\{([\\s\\S]*?)\\n\\}`))[1].matchAll(/^\t([a-z_]+):/gm)].map((m) => m[1]);

const registered = new Set([
	...keys("src/lib/agent/tools.ts", "emailToolSchemas").filter((name) => name !== "edit_draft" && name !== "review_draft_send"),
	...keys("src/lib/calendar/tools.ts", "calendarToolSchemas"),
	...["src/lib/mcp/server.ts", "src/lib/mcp/send-tools.ts", "src/lib/mcp/admin-tools.ts"].flatMap((path) => [...read(path).matchAll(/registerTool\("([a-z_]+)"/g)].map((m) => m[1])),
]);

test("every MCP tool has a title and safety hints", () => {
	assert.ok(registered.size >= 30);
	for (const name of registered) assert.ok(labelled.has(name), `${name} needs a label in tool-labels.ts`);
});

test("tools that send, delete or move mail are marked destructive; lookups are read-only", () => {
	for (const name of ["send_email", "send_draft", "create_campaign", "control_campaign", "move_email", "move_emails", "discard_draft", "delete_events"]) assert.equal(labelled.get(name), "risky", name);
	for (const name of ["list_emails", "get_email", "get_thread", "search_emails", "list_mailboxes", "get_schedule"]) assert.equal(labelled.get(name), "read", name);
	assert.equal(labelled.get("request_send"), "change", "request_send never sends");
});

test("every registration goes through the labeller", () => {
	const server = read("src/lib/mcp/server.ts");
	assert.ok(server.indexOf("labelTools(server)") < server.indexOf("registerTool("));
});
