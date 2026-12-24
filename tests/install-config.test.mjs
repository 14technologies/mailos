import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildConfigProblem } from "../scripts/check-build-config.mjs";
import { keepDeployedStorage } from "../scripts/keep-deployed-storage.mjs";
import { keepInstallConfig, parseJsonc } from "../scripts/keep-install-config.mjs";

const shipped = parseJsonc(readFileSync("wrangler.jsonc", "utf8"));

test("the shipped config belongs to nobody: new names, no database id, no address", () => {
	assert.equal(shipped.name, "mailos");
	assert.equal(shipped.vars.CF_EMAIL_WORKER_NAME, "mailos");
	assert.equal(shipped.d1_databases[0].database_id, undefined);
	assert.equal(shipped.routes, undefined);
	assert.doesNotMatch(JSON.stringify(shipped), /mailflare/);
	for (const consumer of shipped.queues.consumers) assert.ok(shipped.queues.producers.some((item) => item.queue === consumer.queue));
});

test("an update keeps the installation's database, bucket, queues, address and variables", () => {
	const installed = structuredClone(shipped);
	installed.name = "acme-mail";
	installed.vars = { CF_EMAIL_WORKER_NAME: "acme-mail", APP_URL: "https://mail.acme.test" };
	installed.routes = [{ pattern: "mail.acme.test", custom_domain: true }];
	installed.d1_databases[0].database_id = "11111111-2222-3333-4444-555555555555";
	installed.d1_databases[0].database_name = "acme-db";
	installed.r2_buckets[0].bucket_name = "acme-raw";
	installed.queues.producers.forEach((item) => { item.queue = item.queue.replace("mailos", "acme"); });
	installed.queues.consumers.forEach((item) => { item.queue = item.queue.replace("mailos", "acme"); });
	installed.triggers = { crons: ["0 2 * * *"] };
	const updated = structuredClone(shipped);
	updated.vars.NEW_SETTING = "1";
	updated.migrations.push({ tag: "v2", new_sqlite_classes: ["Another"] });
	updated.kv_namespaces = [{ binding: "CACHE" }];

	const merged = keepInstallConfig(installed, updated);
	assert.equal(merged.name, "acme-mail");
	assert.equal(merged.d1_databases[0].database_id, "11111111-2222-3333-4444-555555555555");
	assert.equal(merged.d1_databases[0].database_name, "acme-db");
	assert.equal(merged.r2_buckets[0].bucket_name, "acme-raw");
	assert.deepEqual(merged.queues.producers.map((item) => item.queue), ["acme-inbound", "acme-outbound", "acme-agent"]);
	assert.deepEqual(merged.queues.consumers.map((item) => item.queue), ["acme-inbound", "acme-outbound", "acme-agent"]);
	assert.deepEqual(merged.routes, installed.routes);
	assert.deepEqual(merged.vars, { CF_EMAIL_WORKER_NAME: "acme-mail", NEW_SETTING: "1", APP_URL: "https://mail.acme.test" });
	// New parts of the release arrive.
	assert.deepEqual(merged.triggers, updated.triggers);
	assert.deepEqual(merged.migrations.map((item) => item.tag), ["v1", "v2"]);
	assert.deepEqual(merged.kv_namespaces, [{ binding: "CACHE" }]);
});

test("a build stops before it can give an old Worker a new database", () => {
	assert.match(buildConfigProblem({ WRANGLER_CI_OVERRIDE_NAME: "mailflare" }, { name: "mailos" }), /new, empty database/);
	assert.equal(buildConfigProblem({ WRANGLER_CI_OVERRIDE_NAME: "mailflare" }, { name: "mailflare" }), null);
	assert.equal(buildConfigProblem({ WRANGLER_CI_OVERRIDE_NAME: "acme" }, { name: "mailos" }), null);
	assert.equal(buildConfigProblem({}, { name: "mailos" }), null);
	assert.throws(() => execFileSync(process.execPath, ["scripts/check-build-config.mjs"], { env: { ...process.env, WRANGLER_CI_OVERRIDE_NAME: "mailflare" }, stdio: "pipe" }));
});

test("without a database id the deploy keeps the storage the Worker already uses, whatever its name", () => {
	const deployed = keepDeployedStorage(shipped, "acme");
	assert.equal(deployed.d1_databases[0].binding, "DB");
	assert.equal(deployed.d1_databases[0].database_name, undefined);
	assert.equal(deployed.d1_databases[0].migrations_dir, "drizzle/migrations");
	assert.deepEqual(deployed.r2_buckets, [{ binding: "BUCKET" }]);
	assert.deepEqual(deployed.queues, shipped.queues);
	assert.equal(deployed.vars.CF_EMAIL_WORKER_NAME, "acme");
	assert.equal(keepDeployedStorage(shipped).vars.CF_EMAIL_WORKER_NAME, "mailos");
	assert.equal(shipped.d1_databases[0].database_name, "mailos");
	// An installation's own config says exactly what it wants.
	const own = structuredClone(shipped);
	own.d1_databases[0].database_id = "11111111-2222-3333-4444-555555555555";
	assert.deepEqual(keepDeployedStorage(own, "acme"), own);
	// Both ways of deploying go through the build.
	assert.match(JSON.parse(readFileSync("package.json", "utf8")).scripts.build, /vp build && node scripts\/keep-deployed-storage\.mjs$/);
});

test("comments and trailing commas are read, text inside strings is left alone", () => {
	assert.deepEqual(parseJsonc('{ // note\n "url": "https://a.test/x", /* b */ "list": [1, 2,], "text": "a, ] // b", }'), { url: "https://a.test/x", list: [1, 2], text: "a, ] // b" });
});
