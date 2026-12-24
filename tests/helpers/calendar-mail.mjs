import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-calendar-mail-"));
after(() => rmSync(directory, { recursive: true, force: true }));

// The calendar and booking routes with their real database and send path; only the request context is replaced.
const mocks = {
	"@/lib/cloudflare": "export const getEnv = () => globalThis.__calendarMail.env;",
	"@/lib/auth/cookies": "export const getCurrentUser = async () => globalThis.__calendarMail.user;",
	"@/lib/api/key-auth": "export const authenticateApiRequest = async () => globalThis.__calendarMail.key; export const hasScope = (scopes, scope) => scopes.includes(scope);",
	"next/server": "export const NextResponse = { json: (body, init) => Response.json(body, init) };",
};
await build({
	stdin: {
		contents: `
			export { POST as createEvent } from "./src/app/api/calendar/events/route.ts";
			export { PATCH as updateEvent, DELETE as deleteEvent } from "./src/app/api/calendar/events/[eventId]/route.ts";
			export { GET as bookingPage, POST as book } from "./src/app/api/public/booking/[eventId]/route.ts";
			export { runCalendarTool } from "./src/lib/calendar/tools.ts";
			export { getDb } from "./src/db/index.ts";
			export { users } from "./src/db/schema/index.ts";
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
		`,
		resolveDir: root,
		sourcefile: "calendar-mail-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	alias: { "@": join(root, "src") },
	logLevel: "silent",
	plugins: [{ name: "request-context", setup(builder) {
		builder.onResolve({ filter: /.*/ }, ({ path }) => path in mocks ? { path, namespace: "mock" } : undefined);
		builder.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({ contents: mocks[path], loader: "js" }));
	} }],
});
const app = await import(pathToFileURL(join(directory, "entry.mjs")).href);

/** One user with a mailbox. `refuse` holds addresses the sending service rejects. */
export async function createCalendarFixture(t) {
	const database = new app.SqliteDatabase(join(directory, `${crypto.randomUUID()}.sqlite`));
	t.after(() => database.db.close());
	await app.applyMigrations(database, join(root, "drizzle/migrations"));
	const raw = database.db;
	raw.prepare("INSERT INTO users (id, email, name, password_hash, booking_username, created_at) VALUES ('u1', 'kevin@example.com', 'Kevin', 'x', 'kevin', 1)").run();
	raw.prepare("INSERT INTO domains (id, user_id, hostname, zone_id, sending_provider, created_at) VALUES ('d1', 'u1', 'example.com', 'zone', 'cloudflare', 1)").run();
	raw.prepare("INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES ('mb1', 'u1', 'd1', 'kevin', 1)").run();
	const sent = [];
	const refuse = new Set();
	const env = {
		DB: database,
		APP_URL: "https://mail.example.com",
		OUTBOUND_QUEUE: { send: async () => undefined },
		BUCKET: { get: async () => null, put: async () => undefined, delete: async () => undefined },
		EMAIL: { send: async (message) => {
			const to = [message.to].flat().join();
			if (refuse.has(to) || refuse.has("*")) throw new Error("address refused");
			const [file] = message.attachments ?? [];
			sent.push({ to, from: message.from, subject: message.subject, text: message.text, type: file?.type, ics: file ? readCalendar(file.content) : null });
			return { messageId: `<${crypto.randomUUID()}@example.com>` };
		} },
	};
	const context = { env, user: null, key: null };
	globalThis.__calendarMail = context;
	[context.user] = await app.getDb(env).select().from(app.users);
	const call = async (handler, method, body, eventId, headers = {}) => {
		const request = new Request("https://mail.example.com/api", { method, headers: { "Content-Type": "application/json", ...headers }, body: body && JSON.stringify(body) });
		const response = await handler(request, { params: Promise.resolve({ eventId }) });
		return { status: response.status, body: await response.json() };
	};
	return {
		env, raw, sent, refuse, context,
		create: (body, headers) => call(app.createEvent, "POST", body, undefined, headers),
		update: (id, body, headers) => call(app.updateEvent, "PATCH", body, id, headers),
		remove: (id, body = {}, headers) => call(app.deleteEvent, "DELETE", body, id, headers),
		/** An assistant's change, after the user approved it. */
		approveTool: (name, input) => app.runCalendarTool({ env, user: context.user, confirmed: true }, name, input),
		slots: async (id) => (await (await app.bookingPage(new Request("https://mail.example.com/api"), { params: Promise.resolve({ eventId: id }) })).json()).slots,
		book: (id, body) => call(app.book, "POST", body, id),
		events: () => raw.prepare("SELECT * FROM calendar_events ORDER BY rowid").all(),
		take: () => sent.splice(0),
	};
}

function readCalendar(content) {
	const text = typeof content === "string" ? Buffer.from(content, "base64").toString() : Buffer.from(content).toString();
	return text.replace(/\r\n /g, "");
}
