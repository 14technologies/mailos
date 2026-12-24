import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "license-lifetime-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	stdin: {
		contents: `
			export { SqliteDatabase } from "./server/runtime/sqlite-database.ts";
			export { applyMigrations } from "./server/runtime/migrate.ts";
			export { createSession } from "./src/lib/auth/session.ts";
			export { evaluateLicense } from "./src/lib/licenses/state.ts";
			export * as service from "./src/lib/licenses/service.ts";
			export { checkoutUrlFor } from "./src/lib/licenses/mailos-plans.ts";
			export { hasPaidLicense, licenseNotices } from "./src/app/(admin)/licenses/utils.ts";
			export { defaultTranslator } from "./src/lib/i18n/utils.ts";
			export * as licenses from "./src/app/api/licenses/route.ts";
			export * as activateRoute from "./src/app/api/licenses/activate/route.ts";
			export * as validateRoute from "./src/app/api/licenses/validate/route.ts";
			export * as deactivateRoute from "./src/app/api/licenses/deactivate/route.ts";
		`,
		resolveDir: root,
		sourcefile: "license-lifetime-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node24",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	alias: { "next/headers": "next/headers.js", "next/server": "next/server.js", "cloudflare:workers": "./server/runtime/cloudflare-workers.ts" },
	logLevel: "silent",
});
const { SqliteDatabase, applyMigrations, createSession, evaluateLicense, service, checkoutUrlFor, hasPaidLicense, licenseNotices, defaultTranslator,
	licenses, activateRoute, validateRoute, deactivateRoute } = await import(pathToFileURL(join(directory, "entry.mjs")).href);

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2027, 11, 20);
const seconds = (ms) => Math.floor(ms / 1000);
const proof = (expires, checkedAt = NOW - 30 * DAY) => JSON.stringify({ token: JSON.stringify({ expires: expires ? seconds(expires) : 0, checked_at: seconds(checkedAt) }), signature: "x" });
const row = (values) => ({ plan: "pro", state: "active", licenseProof: null, licenseKeyEncrypted: null, ...values });

test("a license without a signed reply is never cut off and asks for one check", () => {
	const result = evaluateLicense(row({}), Date.UTC(2090, 0, 1));
	assert.equal(result.active, true);
	assert.equal(result.needsCheck, true);
	assert.equal(result.expiresAt, null);
	assert.equal(result.lifetime, false);
});

test("a lifetime license never ends", () => {
	const result = evaluateLicense(row({ licenseProof: proof(0) }), Date.UTC(2090, 0, 1));
	assert.deepEqual([result.active, result.lifetime, result.needsCheck], [true, true, false]);
});

test("a yearly plan pauses 7 days after its end date, not before", () => {
	const ended = row({ licenseProof: proof(NOW) });
	assert.equal(evaluateLicense(ended, NOW - 1).active, true);
	assert.equal(evaluateLicense(ended, NOW + 7 * DAY - 1).active, true);
	const later = evaluateLicense(ended, NOW + 7 * DAY);
	assert.deepEqual([later.active, later.state, later.expiresAt.getTime(), later.pausesAt.getTime()], [false, "expired", NOW, NOW + 7 * DAY]);
});

test("with a saved key the plan waits for the store's word after the end date", () => {
	const unconfirmed = row({ licenseProof: proof(NOW, NOW - DAY), licenseKeyEncrypted: "v1.a.b" });
	assert.equal(evaluateLicense(unconfirmed, NOW + 60 * DAY).active, true);
	const confirmed = row({ licenseProof: proof(NOW, NOW + DAY), licenseKeyEncrypted: "v1.a.b" });
	assert.equal(evaluateLicense(confirmed, NOW + 6 * DAY).active, true);
	assert.equal(evaluateLicense(confirmed, NOW + 8 * DAY).active, false);
});

test("an unreadable signed reply counts as none, and free or refused licenses stay off", () => {
	assert.equal(evaluateLicense(row({ licenseProof: "broken" }), NOW).active, true);
	assert.equal(evaluateLicense(row({ plan: "community" }), NOW).active, false);
	assert.equal(evaluateLicense(row({ state: "invalid", licenseProof: proof(0) }), NOW).active, false);
});

test("checkout links open the chosen plan", () => {
	assert.equal(checkoutUrlFor("pro"), "https://14technologies.com/checkout/?product=mailos-pro&plan=yearly");
	assert.equal(checkoutUrlFor("pro", "lifetime"), "https://14technologies.com/checkout/?product=mailos-pro&plan=lifetime");
	assert.equal(checkoutUrlFor("team"), "https://14technologies.com/checkout/?product=mailos-team&plan=yearly");
});

/** A stand-in for 14technologies.com that signs its replies with its own key. */
function createStore(t) {
	const { publicKey, privateKey } = generateKeyPairSync("ed25519");
	const keys = new Map();
	const calls = [];
	const store = { keys, calls, mode: "up", publicKey: Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("base64") };
	const refuse = (code, message, status = 403) => Response.json({ code, message, data: { status } }, { status });
	t.mock.method(globalThis, "fetch", async (url, init) => {
		assert.match(String(url), /^https:\/\/store\.test\/wp-json\/fourteen\/v1\/license\/(activate|check|deactivate)$/);
		const action = String(url).split("/").pop();
		const body = JSON.parse(init.body);
		calls.push({ action, key: body.key, product: body.product, site: body.site });
		if (store.mode === "down") throw new TypeError("fetch failed");
		if (store.mode === "busy") return refuse("too_many", "Too many requests", 429);
		if (store.mode === "broken") return new Response("<h1>error</h1>", { status: 500 });
		const license = keys.get(body.key.trim().toUpperCase());
		if (!license || license.product !== body.product) return refuse("not_found", "License not found", 404);
		const ended = license.expires && license.expires <= Date.now();
		if (action === "deactivate") { license.site = null; return Response.json({ ok: true }); }
		if (action === "check" && license.site !== body.site) return refuse("not_activated", "Not activated", 404);
		if (action === "activate") {
			if (ended) return refuse("license_expired", "This license has expired");
			if (license.site && license.site !== body.site) return refuse("site_limit", "This license is in use on another site");
			license.site = body.site;
		}
		const token = JSON.stringify({ product: license.product, site: body.site, instance: body.instance, nonce: body.nonce, plan: license.term, expires: license.expires ? seconds(license.expires) : 0, status: license.status ?? "active", checked_at: seconds(Date.now()) });
		return Response.json({ token, signature: sign(null, Buffer.from(token), privateKey).toString("base64") });
	});
	return store;
}

async function fixture(t, { migrateTo } = {}) {
	t.mock.timers.enable({ apis: ["Date"], now: NOW });
	const database = new SqliteDatabase(":memory:");
	t.after(() => database.db.close());
	await applyMigrations(database, join(root, "drizzle/migrations"));
	if (migrateTo === "before-0092") database.db.exec("ALTER TABLE license_settings DROP COLUMN license_key_encrypted");
	const store = createStore(t);
	const objects = new Map();
	const env = {
		DB: database, MAILOS_RUNTIME: "node", CF_TOKEN: "test-only",
		FOURTEEN_LICENSE_SERVER: "https://store.test", FOURTEEN_LICENSE_PUBLIC_KEY: store.publicKey,
		BUCKET: {
			async put(key, value) { objects.set(key, String(value)); },
			async get(key) { return objects.has(key) ? { text: async () => objects.get(key) } : null; },
		},
	};
	const read = () => ({ ...database.db.prepare("SELECT * FROM license_settings WHERE id='default'").get() });
	return { env, store, objects, sql: database.db, read, site: "https://mail.test" };
}
const yearly = (product = "mailos-pro") => ({ product, term: "yearly", expires: NOW + 365 * DAY });

test("activating finds the plan by itself, keeps the key encrypted and reports the end date", async t => {
	const f = await fixture(t);
	f.store.keys.set("TEAM-KEY", yearly("mailos-team"));
	const status = await service.activateLicense(f.env, "TEAM-KEY", f.site);
	assert.deepEqual([status.active, status.plan, status.keySaved, status.needsCheck], [true, "team", true, false]);
	assert.equal(status.expiresAt.getTime(), NOW + 365 * DAY);
	const stored = f.read();
	assert.match(stored.license_key_encrypted, /^v1\./);
	assert.equal(JSON.stringify(stored).includes("TEAM-KEY"), false);
	assert.deepEqual(f.store.calls.map((call) => call.product), ["mailos-pro", "mailos-team"]);
});

test("the daily check picks up a renewal and pauses a plan that ended", async t => {
	const f = await fixture(t);
	const license = yearly();
	f.store.keys.set("PRO-KEY", license);
	await service.activateLicense(f.env, "PRO-KEY", f.site);
	t.mock.timers.setTime(license.expires + 2 * DAY);
	await service.runLicenseCheck(f.env);
	assert.equal((await service.getLicenseEntitlements(f.env)).plan, "pro", "inside the 7 days");
	t.mock.timers.setTime(license.expires + 8 * DAY);
	await service.runLicenseCheck(f.env);
	const paused = await service.getLicenseStatus(f.env);
	assert.deepEqual([paused.active, paused.state, paused.plan, paused.licensedPlan], [false, "expired", "community", "pro"]);
	license.expires += 365 * DAY;
	await service.runLicenseCheck(f.env);
	const renewed = await service.getLicenseStatus(f.env);
	assert.deepEqual([renewed.active, renewed.plan, renewed.expiresAt.getTime()], [true, "pro", license.expires]);
});

test("an unreachable, busy or failing store never pauses anyone", async t => {
	for (const mode of ["down", "busy", "broken"]) await t.test(mode, async t => {
		const f = await fixture(t);
		const license = yearly();
		f.store.keys.set("PRO-KEY", license);
		await service.activateLicense(f.env, "PRO-KEY", f.site);
		f.store.mode = mode;
		t.mock.timers.setTime(license.expires + 90 * DAY);
		t.mock.method(console, "warn", () => undefined);
		await service.runLicenseCheck(f.env);
		assert.equal((await service.getLicenseEntitlements(f.env)).plan, "pro");
	});
});

test("a license suspended on the store pauses, and a refusal before the end date does not", async t => {
	const f = await fixture(t);
	const license = yearly();
	f.store.keys.set("PRO-KEY", license);
	await service.activateLicense(f.env, "PRO-KEY", f.site);
	t.mock.method(console, "warn", () => undefined);
	license.site = null;
	await service.runLicenseCheck(f.env);
	assert.equal((await service.getLicenseStatus(f.env)).active, true);
	license.site = "mail.test";
	license.status = "suspended";
	await service.runLicenseCheck(f.env);
	assert.deepEqual([(await service.getLicenseStatus(f.env)).active, f.read().state], [false, "invalid"]);
	license.status = "active";
	assert.equal((await service.validateLicense(f.env, "", f.site)).active, true);
});

test("a server activated before signed replies keeps working and one check completes it", async t => {
	const f = await fixture(t);
	const license = { ...yearly(), site: "mail.test" };
	f.store.keys.set("OLD-KEY", license);
	await service.activateLicense(f.env, "OLD-KEY", f.site);
	f.sql.exec("UPDATE license_settings SET license_proof=NULL, license_key_encrypted=NULL");
	await service.runLicenseCheck(f.env);
	t.mock.timers.setTime(NOW + 10 * 365 * DAY);
	assert.deepEqual([(await service.getLicenseStatus(f.env)).active, (await service.getLicenseStatus(f.env)).needsCheck], [true, true]);
	t.mock.timers.setTime(NOW + DAY);
	const checked = await service.validateLicense(f.env, "OLD-KEY", f.site);
	assert.deepEqual([checked.active, checked.needsCheck, checked.keySaved], [true, false, true]);
	await assert.rejects(service.validateLicense({ ...f.env }, "WRONG", f.site), /not found/i);
	assert.equal((await service.getLicenseStatus(f.env)).active, true, "a wrong key changes nothing");
});

test("between the update and Update database the license still counts", async t => {
	const f = await fixture(t, { migrateTo: "before-0092" });
	f.sql.exec("INSERT INTO license_settings (id, instance_id, plan, state, features, license_key_hash, instance_url, updated_at) VALUES ('default','i','team','active','[]','h','https://mail.test',1) ON CONFLICT(id) DO UPDATE SET plan='team', state='active'");
	assert.equal((await service.getLicenseEntitlements(f.env)).plan, "team");
	await service.runLicenseCheck(f.env);
	assert.equal((await service.getLicenseEntitlements(f.env)).plan, "team");
	// A key is refused before the store hears of it, so nothing is half done there.
	f.store.keys.set("NEW-KEY", yearly());
	await assert.rejects(service.activateLicense(f.env, "NEW-KEY", f.site), /license_settings|no such column/);
	await assert.rejects(service.deactivateLicense(f.env), /license_settings|no such column/);
	assert.deepEqual(f.store.calls, []);
});

test("a new key replaces an active or ended one and frees the old key", async t => {
	const f = await fixture(t);
	const pro = yearly();
	f.store.keys.set("PRO-KEY", pro).set("TEAM-KEY", { ...yearly("mailos-team"), expires: NOW + 900 * DAY });
	await service.activateLicense(f.env, "PRO-KEY", f.site);
	const upgraded = await service.validateLicense(f.env, "TEAM-KEY", f.site);
	assert.deepEqual([upgraded.plan, upgraded.active], ["team", true]);
	assert.equal(pro.site, null, "the Pro key can be used elsewhere");
	pro.expires = NOW + 900 * DAY;
	t.mock.timers.setTime(NOW + 899 * DAY);
	f.store.keys.get("TEAM-KEY").expires = NOW + 800 * DAY;
	await service.runLicenseCheck(f.env);
	assert.equal((await service.getLicenseStatus(f.env)).active, false);
	assert.deepEqual([(await service.validateLicense(f.env, "PRO-KEY", f.site)).plan, (await service.getLicenseStatus(f.env)).active], ["pro", true]);
});

test("typing the active key in other letters does not free it on the store, so a renewal still arrives", async t => {
	const f = await fixture(t);
	const license = yearly();
	f.store.keys.set("PRO-KEY", license);
	await service.activateLicense(f.env, "pro-key", f.site);
	assert.equal((await service.validateLicense(f.env, "PRO-KEY", f.site)).active, true);
	assert.equal(license.site, "mail.test", "the license stays activated for this server");
	const ended = license.expires;
	license.expires += 365 * DAY;
	t.mock.timers.setTime(ended + 8 * DAY);
	await service.runLicenseCheck(f.env);
	const status = await service.getLicenseStatus(f.env);
	assert.deepEqual([status.active, status.expiresAt.getTime()], [true, license.expires]);
});

test("a check while the file storage is down keeps the key that was saved before", async t => {
	const f = await fixture(t);
	f.store.keys.set("PRO-KEY", yearly());
	await service.activateLicense(f.env, "PRO-KEY", f.site);
	const saved = f.read().license_key_encrypted;
	t.mock.method(console, "warn", () => undefined);
	t.mock.method(f.env.BUCKET, "get", async () => { throw new Error("storage is down"); });
	for (const action of ["validateLicense", "activateLicense"]) {
		assert.equal((await service[action](f.env, "PRO-KEY", f.site)).keySaved, true, action);
		assert.equal(f.read().license_key_encrypted, saved, action);
	}
});

test("deactivating frees the key on the store, with the saved or an entered key", async t => {
	const f = await fixture(t);
	const license = yearly();
	f.store.keys.set("PRO-KEY", license);
	await service.activateLicense(f.env, "PRO-KEY", f.site);
	await assert.rejects(service.deactivateLicense(f.env, "OTHER"), /does not match/);
	await service.deactivateLicense(f.env);
	assert.equal(license.site, null);
	assert.deepEqual([f.read().plan, f.read().license_key_encrypted], ["community", null]);
	await service.activateLicense(f.env, "PRO-KEY", f.site);
	f.sql.exec("UPDATE license_settings SET license_key_encrypted=NULL");
	await service.deactivateLicense(f.env, "PRO-KEY");
	assert.equal(license.site, null);
	// A saved copy this server cannot read must not look like a freed key.
	await service.activateLicense(f.env, "PRO-KEY", f.site);
	f.sql.exec("UPDATE license_settings SET license_key_encrypted='unreadable'");
	await assert.rejects(service.deactivateLicense(f.env), /cannot be read/);
	assert.equal(f.read().plan, "pro");
	await service.deactivateLicense(f.env, "PRO-KEY");
	assert.equal(license.site, null);
});

test("the license routes work in every state and only for the primary admin", async t => {
	const f = await fixture(t);
	f.sql.exec(`INSERT INTO users (id,email,password_hash,name,role,is_primary_admin,created_at) VALUES ('owner','owner@mail.test','hash','Owner','admin',1,1),('user','user@mail.test','hash','User','user',0,1)`);
	globalThis.__mailosNodeEnv = f.env;
	t.after(() => { delete globalThis.__mailosNodeEnv; });
	const sessions = { owner: await createSession(f.env, "owner"), user: await createSession(f.env, "user") };
	const request = (path, body, actor = "owner") => new Request(`https://mail.test/api/licenses${path}`, {
		method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${sessions[actor]}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}),
	});
	f.store.keys.set("PRO-KEY", yearly());
	assert.equal((await licenses.GET(request("", null, "user"))).status, 403);
	assert.equal((await activateRoute.POST(request("/activate", { licenseKey: "PRO-KEY" }, "user"))).status, 403);
	const free = await (await licenses.GET(request(""))).json();
	assert.deepEqual([free.license.plan, free.usage.logins], ["community", { used: 2, limit: 1 }]);
	assert.equal(hasPaidLicense(free.license), false);
	assert.equal((await activateRoute.POST(request("/activate", { licenseKey: "PRO-KEY" }))).status, 200);
	const active = await (await licenses.GET(request(""))).json();
	assert.deepEqual([active.license.plan, active.usage.logins.limit, active.usage.domains.limit, active.usage.mailboxes.limit], ["pro", 10, 3, 50]);
	assert.match(licenseNotices(active.license, defaultTranslator, NOW)[0].text, /^Valid until /);
	assert.equal(JSON.stringify(active).includes("PRO-KEY"), false);
	assert.equal((await validateRoute.POST(request("/validate", {}))).status, 200, "the saved key is enough");
	assert.equal((await deactivateRoute.POST(request("/deactivate", {}))).status, 200);
	assert.equal((await validateRoute.POST(request("/validate", {}))).status, 400, "nothing is saved any more");
});
