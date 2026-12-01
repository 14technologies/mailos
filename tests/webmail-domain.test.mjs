import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "webmail-domain-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	entryPoints: [join(root, "src/lib/domains/webmail-domain.ts")],
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	logLevel: "silent",
});
const { webmailHostname, ensureWebmailDomain, getWebmailDomainStatus } = await import(pathToFileURL(join(directory, "entry.mjs")).href);

const env = { CF_TOKEN: "test-token" };

/** Minimal Cloudflare API: one zone on account "acct", an in-memory Workers Custom Domain list. */
function stubCloudflare({ domains = [], putError = null } = {}) {
	const calls = [];
	globalThis.fetch = async (url, init = {}) => {
		const { pathname, searchParams } = new URL(url);
		const path = pathname.replace("/client/v4", "");
		calls.push(`${init.method ?? "GET"} ${path}`);
		const ok = (result) => Response.json({ success: true, errors: [], result });
		if (path === "/zones/zone-1") return ok({ id: "zone-1", name: "acme.test", account: { id: "acct" } });
		if (path === "/accounts/acct/workers/domains" && (init.method ?? "GET") === "GET") {
			return ok(domains.filter((domain) => domain.hostname === searchParams.get("hostname")));
		}
		if (path === "/accounts/acct/workers/domains" && init.method === "PUT") {
			if (putError) return Response.json({ success: false, errors: [putError.error], result: null }, { status: putError.status });
			const body = JSON.parse(init.body);
			domains.push({ id: "d1", ...body });
			return ok({ id: "d1", ...body });
		}
		return Response.json({ success: false, errors: [{ code: 7003, message: "not stubbed" }] }, { status: 404 });
	};
	return { calls, domains };
}

test("webmail hostname is mail.<domain>", () => {
	assert.equal(webmailHostname("Acme.test"), "mail.acme.test");
	assert.equal(webmailHostname("mail.acme.test"), "mail.acme.test");
});

test("attaches mail.<domain> to the mailos Worker once", async () => {
	const cf = stubCloudflare();
	assert.equal((await getWebmailDomainStatus(env, "zone-1", "acme.test")).status, "missing");
	const first = await ensureWebmailDomain(env, "zone-1", "acme.test");
	assert.deepEqual(first, { hostname: "mail.acme.test", url: "https://mail.acme.test", status: "active" });
	assert.deepEqual(cf.domains[0], { id: "d1", hostname: "mail.acme.test", service: "mailos", zone_id: "zone-1", environment: "production" });
	await ensureWebmailDomain(env, "zone-1", "acme.test");
	assert.equal(cf.calls.filter((call) => call.startsWith("PUT")).length, 1, "second call must not re-attach");
});

test("reports a hostname used by another Worker instead of taking it over", async () => {
	stubCloudflare({ domains: [{ id: "x", hostname: "mail.acme.test", service: "other-app", zone_id: "zone-1" }] });
	const status = await ensureWebmailDomain(env, "zone-1", "acme.test");
	assert.equal(status.status, "taken");
});

test("a token without Workers Routes permission gives a fix-it hint, not an exception", async () => {
	stubCloudflare({ putError: { status: 403, error: { code: 10000, message: "Authentication error" } } });
	const status = await ensureWebmailDomain(env, "zone-1", "acme.test");
	assert.equal(status.status, "needs_permission");
	assert.match(status.message, /Workers Routes/);
});

test("an existing DNS record is reported as taken", async () => {
	stubCloudflare({ putError: { status: 409, error: { code: 100117, message: "Hostname already has externally managed DNS records (A, CNAME, etc)." } } });
	assert.equal((await ensureWebmailDomain(env, "zone-1", "acme.test")).status, "taken");
});

test("manual DNS, Docker and token-less installs are left alone", async () => {
	const cf = stubCloudflare();
	assert.equal((await ensureWebmailDomain(env, "manual", "acme.test")).status, "unsupported");
	assert.equal((await ensureWebmailDomain({ ...env, MAILOS_RUNTIME: "node" }, "zone-1", "acme.test")).status, "unsupported");
	assert.equal((await ensureWebmailDomain({}, "zone-1", "acme.test")).status, "unsupported");
	assert.equal(cf.calls.length, 0);
});
