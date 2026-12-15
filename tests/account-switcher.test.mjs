import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-account-switcher-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));

// The routes read the browser's cookies through next/headers; tests supply them on globalThis.
const headersStub = {
	name: "next-headers-stub",
	setup(builder) {
		builder.onResolve({ filter: /^next\/headers$/ }, () => ({ path: "next-headers-stub", namespace: "stub" }));
		builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
			contents: "export async function cookies() { return { get(name) { const value = globalThis.testCookies?.[name]; return value === undefined ? undefined : { value }; } }; }",
			loader: "js",
		}));
	},
};

await build({
	stdin: {
		contents: `
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
			export { getDb } from "./src/db/index.ts";
			export { createSession } from "./src/lib/auth/session.ts";
			export { countInboxUnread } from "./src/lib/auth/account-unread.ts";
			export { GET as listAccounts } from "./src/app/api/auth/accounts/route.ts";
			export { POST as logout } from "./src/app/api/auth/logout/route.ts";
		`,
		resolveDir: root,
		sourcefile: "account-switcher-test-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node24",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	plugins: [headersStub],
	alias: { "next/server": "next/server.js", "cloudflare:workers": "./server/runtime/cloudflare-workers.ts" },
	logLevel: "silent",
});
const { SqliteDatabase, applyMigrations, getDb, createSession, countInboxUnread, listAccounts, logout } =
	await import(pathToFileURL(join(directory, "entry.mjs")).href);

async function fixture(t) {
	const database = new SqliteDatabase(":memory:");
	t.after(() => database.db.close());
	await applyMigrations(database, join(root, "drizzle/migrations"));
	const future = Math.floor(Date.now() / 1000) + 86_400;
	const past = Math.floor(Date.now() / 1000) - 86_400;
	database.db.exec(`
		INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, created_at) VALUES
			('fariha', 'fariha@one.test', 'hash', 'Fariha', 'user', 0, 1),
			('info', 'info@one.test', 'hash', 'Info', 'user', 0, 1);
		INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES ('one', 'fariha', 'one.test', 'zone-one', 'active', 1);
		INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES
			('mb-fariha', 'fariha', 'one', 'fariha', 1),
			('mb-info', 'info', 'one', 'info', 1);
		INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, status, read, snoozed_until, created_at) VALUES
			('f1', 'fariha', 'mb-fariha', 'inbound', 'a@x.test', 'fariha@one.test', 'received', 0, NULL, 1),
			('f2', 'fariha', 'mb-fariha', 'inbound', 'a@x.test', 'fariha@one.test', 'received', 0, ${past}, 1),
			('f3', 'fariha', 'mb-fariha', 'inbound', 'a@x.test', 'fariha@one.test', 'received', 1, NULL, 1),
			('f4', 'fariha', 'mb-fariha', 'inbound', 'a@x.test', 'fariha@one.test', 'received', 0, ${future}, 1),
			('f5', 'fariha', 'mb-fariha', 'inbound', 'a@x.test', 'fariha@one.test', 'spam', 0, NULL, 1),
			('f6', 'fariha', 'mb-fariha', 'outbound', 'fariha@one.test', 'a@x.test', 'sent', 0, NULL, 1),
			('i1', 'info', 'mb-info', 'inbound', 'a@x.test', 'info@one.test', 'received', 0, NULL, 1),
			('i2', 'info', 'mb-info', 'inbound', 'a@x.test', 'info@one.test', 'received', 0, NULL, 1),
			('i3', 'info', 'mb-info', 'inbound', 'a@x.test', 'info@one.test', 'received', 0, NULL, 1);
	`);
	const env = { DB: database, CF_TOKEN: "test-only", MAILOS_RUNTIME: "node" };
	globalThis.__mailosNodeEnv = env;
	t.after(() => { delete globalThis.__mailosNodeEnv; delete globalThis.testCookies; });
	const fariha = await createSession(env, "fariha");
	const info = await createSession(env, "info");
	globalThis.testCookies = { ep_session: fariha, ep_accounts: `${info}.${fariha}` };
	return { database, env, fariha, info };
}

test("the inbox unread count matches the Inbox folder rules", async (t) => {
	const { env } = await fixture(t);
	const db = getDb(env);
	// f1 and f2 (snooze already over) count; read, still snoozed, spam and sent mail do not.
	assert.equal(await countInboxUnread(db, { id: "fariha", email: "fariha@one.test", role: "user" }), 2);
	assert.equal(await countInboxUnread(db, { id: "info", email: "info@one.test", role: "user" }), 3);
});

test("the accounts list shows each signed-in account with its unread count and no tokens", async (t) => {
	const { fariha } = await fixture(t);
	const response = await listAccounts(new Request("https://mailos.test/api/auth/accounts", { headers: { Authorization: `Bearer ${fariha}` } }));
	assert.equal(response.status, 200);
	const { accounts } = await response.json();
	assert.deepEqual(
		accounts.map(({ email, active, unread }) => ({ email, active, unread })).sort((a, b) => a.email.localeCompare(b.email)),
		[
			{ email: "fariha@one.test", active: true, unread: 2 },
			{ email: "info@one.test", active: false, unread: 3 },
		],
	);
	for (const account of accounts) {
		assert.equal("token" in account, false);
		assert.equal("role" in account, false);
	}
});

test("sign out of all accounts ends every session on this browser", async (t) => {
	const { database, fariha } = await fixture(t);
	assert.equal(database.db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 2);

	const crossSite = await logout(new Request("https://mailos.test/api/auth/logout?all=1", {
		method: "POST",
		headers: { Authorization: `Bearer ${fariha}`, Origin: "https://evil.test" },
	}));
	assert.equal(crossSite.status, 403);
	assert.equal(database.db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 2, "another site cannot sign people out");

	const response = await logout(new Request("https://mailos.test/api/auth/logout?all=1", {
		method: "POST",
		headers: { Authorization: `Bearer ${fariha}`, Origin: "https://mailos.test" },
	}));
	assert.equal(response.status, 200);
	assert.equal(database.db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
	assert.equal((await response.json()).token, undefined, "no account takes over");
	const cleared = response.headers.getSetCookie().join("\n");
	assert.match(cleared, /ep_session=;/);
	assert.match(cleared, /ep_accounts=;/);
});

test("signing out of one account still hands over to the other", async (t) => {
	const { database, fariha, info } = await fixture(t);
	const response = await logout(new Request("https://mailos.test/api/auth/logout", { method: "POST", headers: { Authorization: `Bearer ${fariha}` } }));
	assert.equal((await response.json()).token, info);
	assert.equal(database.db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 1);
});
