import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { build } from "esbuild";

// The product was renamed from "mailflare" to "mailos": data written under the old name must keep working.
const project = join(dirname(fileURLToPath(import.meta.url)), "..");
const temporary = mkdtempSync(join(project, "node_modules", "legacy-names-test-"));
after(() => rmSync(temporary, { recursive: true, force: true }));
async function load(entry, name, mocks = {}) {
	await build({ entryPoints: [join(project, entry)], outfile: join(temporary, name), bundle: true, platform: "node", format: "esm", packages: "external", alias: { "@": join(project, "src") }, logLevel: "silent", plugins: [{ name: "mocks", setup(builder) {
		builder.onResolve({ filter: /^@\/app\/\(dashboard\)\/inbox\/\[messageId\]\/email-html-sanitizer$/ }, (args) => ({ path: args.path, namespace: "mock" }));
		builder.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: "export function sanitizeEmailHtml(v){return v}", loader: "js" }));
	} }] });
	return import(pathToFileURL(join(temporary, name)).href);
}

test("quoted text written before the rename still folds, and new quotes use the new name", async () => {
	const utils = await load("src/components/compose/rich-text-utils.ts", "rich.mjs");
	const legacy = 'Hello<div class="mailflare-quote" data-mailflare-quote="1">old quote</div>';
	assert.deepEqual(utils.splitQuotedHtml(legacy), { body: "Hello", quoted: "old quote" });
	const current = utils.joinQuotedHtml("Hi", "quote");
	assert.match(current, /data-mailos-quote="1"/);
	assert.deepEqual(utils.splitQuotedHtml(current), { body: "Hi", quoted: "quote" });
});

test("the old language cookie is still read, and the new one wins", async () => {
	const mocks = { "next/headers": "export async function cookies(){ return { get: (name) => globalThis.testCookies[name] ? { value: globalThis.testCookies[name] } : undefined } }", "@/lib/cloudflare": "export function getEnv(){return {}}" };
	await build({ entryPoints: [join(project, "src/lib/i18n/server.ts")], outfile: join(temporary, "i18n-server.mjs"), bundle: true, platform: "node", format: "esm", packages: "external", alias: { "@": join(project, "src") }, logLevel: "silent", plugins: [{ name: "cookie-mocks", setup(builder) {
		builder.onResolve({ filter: /^(next\/headers|@\/lib\/cloudflare)$/ }, (args) => ({ path: args.path, namespace: "mock" }));
		builder.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({ contents: mocks[args.path], loader: "js" }));
	} }] });
	const { getRequestLocale } = await import(pathToFileURL(join(temporary, "i18n-server.mjs")).href);
	globalThis.testCookies = { "mailflare-locale": "pt-BR" };
	assert.equal(await getRequestLocale(), "pt-BR");
	globalThis.testCookies = { "mailflare-locale": "pt-BR", "mailos-locale": "fr" };
	assert.equal(await getRequestLocale(), "fr");
	delete globalThis.testCookies;
});

test("an old browser-settings key moves to the new name once, keeping the sign-in token", async () => {
	const { sidebarBootstrapScript } = await load("src/components/sidebar-state-utils.ts", "sidebar.mjs");
	const store = new Map([["mailflare-session-token", "tok"], ["mailflare-theme", "dark"], ["mailos-locale", "keep"], ["mailflare-locale", "old"]]);
	const localStorage = {
		getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k),
	};
	const proxy = new Proxy(localStorage, { ownKeys: () => [...store.keys()], getOwnPropertyDescriptor: (_t, k) => (store.has(k) ? { enumerable: true, configurable: true, value: store.get(k) } : undefined) });
	const document = { documentElement: { style: { setProperty() {} } } };
	new Function("localStorage", "document", sidebarBootstrapScript)(proxy, document);
	assert.equal(store.get("mailos-session-token"), "tok");
	assert.equal(store.get("mailos-theme"), "dark");
	assert.equal(store.get("mailos-locale"), "keep");
	assert.equal([...store.keys()].some((k) => k.startsWith("mailflare-")), false);
});

test("an existing PostgreSQL ledger named mailflare_migrations is renamed, not recreated, so no history is lost", async () => {
	await build({ entryPoints: [join(project, "src/lib/migrations/service.ts")], outfile: join(temporary, "migrations.mjs"), bundle: true, platform: "node", format: "esm", packages: "external", alias: { "@": join(project, "src") }, loader: { ".json": "json" }, logLevel: "silent", plugins: [{ name: "db-mock", setup(builder) {
		builder.onResolve({ filter: /^@\/db\/external$/ }, (args) => ({ path: args.path, namespace: "mock" }));
		builder.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: "export function isExternalDatabase(v){return !!v && !!v.config}", loader: "js" }));
	} }] });
	const service = await import(pathToFileURL(join(temporary, "migrations.mjs")).href);
	const bundle = JSON.parse((await import("node:fs")).readFileSync(join(project, "src/lib/migrations/bundle-postgres.json"), "utf8"));
	const names = bundle.migrations.map((m) => m.name);
	const ran = [];
	let tables = new Set(["mailflare_migrations"]);
	const applied = names.filter((n) => n !== "0013_rename_to_mailos.sql");
	const db = {
		config: { dialect: "postgres" },
		prepare(sql) {
			const statement = { bound: [], bind(...v) { this.bound = v; return this; },
				async first() { const m = /table_name = '(\w+)'/.exec(sql); return m ? (tables.has(m[1]) ? { name: m[1] } : null) : null; },
				async all() { return { results: (/FROM mailflare_migrations/.test(sql) && tables.has("mailflare_migrations")) || (/FROM mailos_migrations/.test(sql) && tables.has("mailos_migrations")) ? applied.map((name) => ({ name })) : [] }; },
				async run() { ran.push(sql); if (/RENAME TO mailos_migrations/.test(sql)) { tables.delete("mailflare_migrations"); tables.add("mailos_migrations"); } return {}; } };
			return statement;
		},
		async batch(statements) { for (const s of statements) ran.push(s.sql ?? "batch"); return []; },
	};
	const before = await service.getMigrationStatus(db);
	assert.deepEqual(before.pending, ["0013_rename_to_mailos.sql"]);
	assert.deepEqual(before.unknown, []);
	await service.applyPendingMigrations(db);
	assert.ok(ran.some((sql) => /ALTER TABLE mailflare_migrations RENAME TO mailos_migrations/.test(sql)));
	assert.ok(ran.indexOf(ran.find((sql) => /RENAME TO mailos_migrations/.test(sql))) < ran.findIndex((sql) => /CREATE TABLE IF NOT EXISTS mailos_migrations/.test(sql)));
	assert.equal(tables.has("mailflare_migrations"), false);
});
