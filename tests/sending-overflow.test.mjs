import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after, beforeEach } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-overflow-"));
after(() => rmSync(directory, { recursive: true, force: true }));

// An in-memory sending_provider_usage table and app_settings row behind a drizzle-shaped stub.
const mocks = {
	"drizzle-orm": "export const eq=(c,v)=>({col:c,val:v});export const sql=(strings,...values)=>({add:values[1]});",
	"@/db/schema": "export const appSettings={id:'id',sendingOverflow:'sendingOverflow'};export const sendingProviderUsage={id:'id',day:'day',provider:'provider',sent:'sent',exhaustedAt:'exhaustedAt'};",
	"@/db": `
		const store=()=>globalThis.__usage??=new Map();
		export function getDb(){return {
			select(){const q={from(t){q.t=t;return q;},where(c){q.c=c;return q;},limit(){return Promise.resolve(globalThis.__settings?[{value:globalThis.__settings}]:[]);},then(ok,fail){const rows=[...store().values()].filter(r=>r.day===q.c.val);return Promise.resolve(rows).then(ok,fail);}};return q;},
			insert(){return {values(v){return {onConflictDoNothing(){if(!store().has(v.id))store().set(v.id,{...v,exhaustedAt:null});return Promise.resolve();},onConflictDoUpdate(){globalThis.__settings=v.sendingOverflow;return Promise.resolve();}};}};},
			update(){return {set(s){return {where(c){const row=store().get(c.val);if(s.sent)row.sent+=s.sent.add;if(s.exhaustedAt)row.exhaustedAt=s.exhaustedAt;return Promise.resolve();}};}};},
		};}`,
};

await build({
	stdin: {
		contents: `
			export * from "./src/lib/email/overflow.ts";
			export * from "./src/lib/email/overflow-senders.ts";
		`,
		resolveDir: root,
		sourcefile: "overflow-test-entry.ts",
	},
	outfile: join(directory, "overflow.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node24",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	plugins: [{
		name: "mock-overflow-deps",
		setup(builder) {
			const names = Object.keys(mocks).map((name) => name.replace(/[/.-]/g, "\\$&")).join("|");
			builder.onResolve({ filter: new RegExp(`^(${names})$`) }, (args) => ({ path: args.path, namespace: "mock" }));
			builder.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({ contents: mocks[args.path], loader: "js" }));
		},
	}],
	logLevel: "silent",
});
const overflow = await import(pathToFileURL(join(directory, "overflow.mjs")).href);

beforeEach(() => {
	globalThis.__usage = new Map();
	globalThis.__settings = undefined;
});

const env = {};
const ok = (id) => async () => ({ messageId: `<${id}@test>` });

test("settings keep both services, drop unknown ones and fall back to the free-plan limits", () => {
	const settings = overflow.normalizeOverflow({
		enabled: true,
		primaryDailyLimit: -5,
		providers: [{ id: "brevo", enabled: true, apiKey: " xkeysib-1 ", dailyLimit: "250" }, { id: "sendgrid", enabled: true }, { id: "brevo", enabled: false }],
	});
	assert.equal(settings.primaryDailyLimit, 100);
	assert.deepEqual(settings.providers.map((p) => p.id), ["brevo", "mailjet"]);
	assert.equal(settings.providers[0].apiKey, "xkeysib-1");
	assert.equal(settings.providers[0].dailyLimit, 250);
	assert.equal(settings.providers[1].dailyLimit, 200);
	// Mailjet without its secret key is not usable; Brevo with a key is.
	settings.providers[1] = { ...settings.providers[1], enabled: true, apiKey: "mj" };
	assert.deepEqual(overflow.activeOverflowProviders(settings).map((p) => p.id), ["brevo"]);
	assert.deepEqual(overflow.activeOverflowProviders({ ...settings, enabled: false }), []);
});

test("mail goes to the first service with room and moves on once it reaches its daily limit", async () => {
	const attempts = [
		{ key: "resend", dailyLimit: 2, send: ok("resend") },
		{ key: "mailjet", dailyLimit: 1, send: ok("mailjet") },
		{ key: "brevo", dailyLimit: 0, send: ok("brevo") },
	];
	const used = [];
	for (let i = 0; i < 5; i += 1) used.push((await overflow.runOverflow(env, attempts, 1)).provider);
	assert.deepEqual(used, ["resend", "resend", "mailjet", "brevo", "brevo"]);
	const usage = await overflow.getUsage(env);
	assert.equal(usage.resend.sent, 2);
	assert.equal(usage.brevo.sent, 2);
});

test("every recipient counts, so a message that would pass the limit goes to the next service", async () => {
	assert.equal(overflow.recipientCount({ to: ["a@x.com"], cc: ["b@x.com"], bcc: ["c@x.com"] }), 3);
	const first = await overflow.runOverflow(env, [
		{ key: "resend", dailyLimit: 2, send: ok("resend") },
		{ key: "brevo", dailyLimit: 300, send: ok("brevo") },
	], 3);
	assert.equal(first.provider, "brevo");
});

test("a quota error marks the service full for the day; a rate limit does not", async () => {
	let resendCalls = 0;
	const attempts = [
		{ key: "resend", dailyLimit: 100, send: async () => { resendCalls += 1; throw new overflow.ProviderQuotaError("Resend: You have reached your daily email sending quota."); } },
		{ key: "brevo", dailyLimit: 300, send: ok("brevo") },
	];
	assert.equal((await overflow.runOverflow(env, attempts, 1)).provider, "brevo");
	assert.equal((await overflow.runOverflow(env, attempts, 1)).provider, "brevo");
	assert.equal(resendCalls, 1, "a full service is not asked again the same day");
	assert.equal(overflow.looksLikeQuotaError(429, "Too many requests"), false);
	assert.equal(overflow.looksLikeQuotaError(400, "not_enough_credits: Insufficient credits"), true);
});

test("an error from the domain's own service is not retried elsewhere; an overflow service's error moves on", async () => {
	await assert.rejects(
		overflow.runOverflow(env, [
			{ key: "resend", dailyLimit: 100, send: async () => { throw new Error("Resend: Invalid `to` field"); } },
			{ key: "brevo", dailyLimit: 300, send: ok("brevo") },
		], 1),
		/Invalid `to` field/,
	);
	const moved = await overflow.runOverflow(env, [
		{ key: "resend", dailyLimit: 1, send: ok("resend") },
		{ key: "mailjet", dailyLimit: 200, send: async () => { throw new Error("Mailjet: sender not validated"); } },
		{ key: "brevo", dailyLimit: 300, send: ok("brevo") },
	], 2);
	assert.equal(moved.provider, "brevo");
});

test("when every service is full the send fails with a clear message", async () => {
	await overflow.runOverflow(env, [{ key: "resend", dailyLimit: 1, send: ok("resend") }], 1);
	await assert.rejects(
		overflow.runOverflow(env, [{ key: "resend", dailyLimit: 1, send: ok("resend") }], 1),
		(error) => error instanceof overflow.AllProvidersFullError,
	);
});

test("Mailjet drops headers it sets itself and keeps inline images inline", () => {
	const payload = overflow.mailjetPayload({
		from: "\"Acme Sales\" <sales@acme.test>",
		to: ["Pat <pat@example.com>"],
		cc: ["cc@example.com"],
		subject: "Hello",
		html: "<p>Hi</p><img src=\"cid:logo\">",
		text: "Hi",
		headers: { "Message-ID": "<m1@acme.test>", "In-Reply-To": "<p@acme.test>", "List-Unsubscribe": "<https://u>", Date: "x" },
		attachments: [
			{ filename: "a.pdf", type: "application/pdf", content: new TextEncoder().encode("pdf").buffer, disposition: "attachment" },
			{ filename: "logo.png", type: "image/png", content: new Uint8Array([1, 2]).buffer, disposition: "inline", contentId: "logo" },
		],
	}, "<m1@acme.test>");
	const message = payload.Messages[0];
	assert.deepEqual(message.From, { Email: "sales@acme.test", Name: "Acme Sales" });
	assert.deepEqual(message.To, [{ Email: "pat@example.com" }]);
	assert.deepEqual(message.Headers, { "In-Reply-To": "<p@acme.test>", "List-Unsubscribe": "<https://u>" });
	assert.equal(message.CustomID, "m1@acme.test");
	assert.equal(message.Attachments[0].Base64Content, btoa("pdf"));
	assert.equal(message.InlinedAttachments[0].ContentID, "logo");
});

test("Brevo gets custom and reply headers only, and a text body when there is no HTML", () => {
	const payload = overflow.brevoPayload({
		from: "sales@acme.test",
		to: ["pat@example.com"],
		subject: "Hello",
		text: "Hi",
		headers: { "Message-ID": "<m1@acme.test>", References: "<p@acme.test>", "X-Campaign": "c1" },
	});
	assert.deepEqual(payload.sender, { email: "sales@acme.test" });
	assert.equal(payload.textContent, "Hi");
	assert.equal(payload.htmlContent, undefined);
	assert.deepEqual(payload.headers, { References: "<p@acme.test>", "X-Campaign": "c1" });
	assert.deepEqual(overflow.brevoPayload({ from: "a@b.c", to: ["d@e.f"], subject: "s", html: "<p>x</p>", headers: { References: "r" } }, false).headers, undefined);
});

test("settings are saved without losing the order", async () => {
	await overflow.saveOverflowSettings(env, overflow.normalizeOverflow({ enabled: true, providers: [{ id: "brevo", enabled: true, apiKey: "k", dailyLimit: 300 }] }));
	const saved = await overflow.getOverflowSettings(env);
	assert.equal(saved.enabled, true);
	assert.deepEqual(saved.providers.map((p) => p.id), ["brevo", "mailjet"]);
});

test("held mail waits until just after the next UTC midnight, spread over half an hour", () => {
	const reset = overflow.nextUsageReset(new Date("2026-12-15T22:10:00+05:00"), 0);
	assert.equal(reset.toISOString(), "2026-12-16T00:05:00.000Z");
	const latest = overflow.nextUsageReset(new Date("2026-12-15T23:59:59Z"), 30 * 60_000 - 1);
	assert.ok(latest < new Date("2026-12-16T00:35:00Z"));
	assert.equal(overflow.isDailyLimitError(new overflow.AllProvidersFullError()), true);
	assert.equal(overflow.isDailyLimitError(new overflow.ProviderQuotaError("Brevo: not_enough_credits")), true);
	assert.equal(overflow.isDailyLimitError(new Error("Resend: Invalid `to` field")), false);
});

// ---- Automatic domain setup (overflow-domains.ts) with Cloudflare DNS and the services faked ----

const setupMocks = {
	...mocks,
	"drizzle-orm": "export const eq=(c,v)=>({col:c,val:v});export const ne=(c,v)=>({ne:v});export const sql=(s,...v)=>({add:v[1]});",
	"@/db/schema": mocks["@/db/schema"] + "export const domains={id:'id',hostname:'hostname',zoneId:'zoneId',sendingProvider:'sendingProvider'};export const mailboxes={localPart:'localPart',displayName:'displayName',domainId:'domainId'};",
	"@/db": `
		export function getDb(){return {
			select(cols){const q={from(t){q.t=t;return q;},where(c){q.c=c;return q;},limit(){return Promise.resolve(globalThis.__settings?[{value:globalThis.__settings}]:[]);},then(ok,fail){
				const rows=q.t.hostname?globalThis.__domains:q.t.localPart?globalThis.__boxes.filter(b=>b.domainId===q.c.val):[];
				return Promise.resolve(rows).then(ok,fail);}};return q;},
			insert(){return {values(v){return {onConflictDoUpdate(){globalThis.__settings=v.sendingOverflow;return Promise.resolve();},onConflictDoNothing(){return Promise.resolve();}};}};},
			update(){return {set(){return {where(){return Promise.resolve();}};}};},
		};}`,
	"@/lib/cloudflare-dns": `
		export async function listDnsRecords(env,zone,{type,name}){return globalThis.__dns.filter(r=>r.type===type&&r.name===name);}
		export async function createDnsRecord(env,zone,r){const rec={id:'r'+globalThis.__dns.length,...r};globalThis.__dns.push(rec);return rec;}
		export async function updateDnsRecordContent(env,zone,id,content){const r=globalThis.__dns.find(x=>x.id===id);r.content=content;return r;}`,
	"@/lib/domains/provision": "export const isManualZone=(z)=>z==='manual';",
};
await build({
	stdin: { contents: `export * from "./src/lib/email/overflow-domains.ts";`, resolveDir: root, sourcefile: "overflow-domains-entry.ts" },
	outfile: join(directory, "overflow-domains.mjs"),
	bundle: true, platform: "node", format: "esm", target: "node24", tsconfig: join(root, "tsconfig.json"), packages: "external",
	plugins: [{
		name: "mock-setup-deps",
		setup(builder) {
			const names = Object.keys(setupMocks).map((name) => name.replace(/[/.-]/g, "\\$&")).join("|");
			builder.onResolve({ filter: new RegExp(`^(${names})$`) }, (args) => ({ path: args.path, namespace: "mock" }));
			builder.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({ contents: setupMocks[args.path], loader: "js" }));
		},
	}],
	logLevel: "silent",
});
const setup = await import(pathToFileURL(join(directory, "overflow-domains.mjs")).href);

function fakeServices(routes) {
	const calls = [];
	globalThis.fetch = async (url, init = {}) => {
		const method = init.method ?? "GET";
		calls.push(`${method} ${url}`);
		for (const [pattern, handler] of routes) {
			if (pattern.test(`${method} ${url}`)) {
				const [status, body] = handler(init);
				return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
			}
		}
		return new Response("{}", { status: 404 });
	};
	return calls;
}

test("SPF gets the service's include once, before its all term, keeping what is there", () => {
	assert.equal(setup.mergeSpf("v=spf1 include:_spf.mx.cloudflare.net include:_spf.mail.hostinger.com ~all", ["spf.mailjet.com"]),
		"v=spf1 include:_spf.mx.cloudflare.net include:_spf.mail.hostinger.com include:spf.mailjet.com ~all");
	assert.equal(setup.mergeSpf("\"v=spf1 include:spf.mailjet.com -all\"", ["spf.mailjet.com"]), "v=spf1 include:spf.mailjet.com -all");
	assert.equal(setup.mergeSpf(null, ["spf.mailjet.com"]), "v=spf1 include:spf.mailjet.com ~all");
	assert.deepEqual(setup.spfIncludes("\"v=spf1 include:spf.mailjet.com ?all\""), ["spf.mailjet.com"]);
});

test("a pasted Brevo key adds the domain, publishes its records on Cloudflare and adds each mailbox as a sender", async () => {
	globalThis.__domains = [{ id: "d1", hostname: "Acme.test", zoneId: "z1" }];
	globalThis.__boxes = [{ domainId: "d1", localPart: "info", displayName: "Acme" }];
	globalThis.__dns = [{ id: "dm", type: "TXT", name: "_dmarc.acme.test", content: "v=DMARC1; p=none; rua=mailto:x@y" }];
	let authenticated = false;
	const records = { brevo_code: { host_name: "@", type: "TXT", value: "brevo-code:abc" }, dkim_record: { host_name: "mail._domainkey", type: "TXT", value: "k=rsa;p=MIG" }, dmarc_record: { host_name: "_dmarc", type: "TXT", value: "v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com" } };
	let added = false;
	const calls = fakeServices([
		[/GET .*\/senders\/domains\/acme\.test$/, () => (added ? [200, { domain: "acme.test", authenticated, dns_records: records }] : [404, { code: "document_not_found" }])],
		[/POST .*\/senders\/domains$/, () => { added = true; return [200, { id: 1 }]; }],
		[/PUT .*\/authenticate$/, () => { authenticated = true; return [200, {}]; }],
		[/POST .*\/senders$/, (init) => [201, { id: 7, sent: JSON.parse(init.body) }]],
	]);
	const [status] = await setup.setUpOverflowDomains({}, { id: "brevo", apiKey: "xkeysib", enabled: true, dailyLimit: 300 });
	assert.equal(status.ready, true);
	assert.deepEqual(globalThis.__dns.map((r) => `${r.type} ${r.name} ${r.content}`).sort(), [
		"TXT _dmarc.acme.test v=DMARC1; p=none; rua=mailto:x@y",
		"TXT acme.test brevo-code:abc",
		"TXT mail._domainkey.acme.test k=rsa;p=MIG",
	], "the domain's own DMARC policy is kept");
	assert.ok(calls.some((c) => c.startsWith("POST https://api.brevo.com/v3/senders")));
});

test("a pasted Mailjet key adds the domain, its ownership and DKIM records, and Mailjet to the existing SPF", async () => {
	globalThis.__domains = [{ id: "d1", hostname: "acme.test", zoneId: "z1" }];
	globalThis.__boxes = [];
	globalThis.__dns = [{ id: "spf", type: "TXT", name: "acme.test", content: "v=spf1 include:_spf.mx.cloudflare.net ~all" }];
	let checked = false;
	fakeServices([
		[/GET .*\/sender\?/, () => [200, { Data: checked ? [{ ID: 5, Email: "*@acme.test", Status: "Active" }] : [] }]],
		[/POST .*\/sender$/, () => [201, { Data: [{ ID: 5, Email: "*@acme.test", Status: "Inactive" }] }]],
		[/GET .*\/dns\?/, () => [200, { Data: [{ ID: 9, Domain: "acme.test", DKIMRecordName: "mailjet._domainkey.acme.test.", DKIMRecordValue: "\"k=rsa; p=MJ\"", SPFRecordValue: "v=spf1 include:spf.mailjet.com ?all", OwnerShipToken: "tok123", OwnerShipTokenRecordName: "mailjet._abc.acme.test." }] }]],
		[/POST .*\/dns\/9\/check$/, () => { checked = true; return [201, { Data: [{ DKIMStatus: "OK", SPFStatus: "OK" }] }]; }],
		[/POST .*\/sender\/5\/validate$/, () => [201, { Data: [{}] }]],
	]);
	const [status] = await setup.setUpOverflowDomains({}, { id: "mailjet", apiKey: "a", secretKey: "b", enabled: true, dailyLimit: 200 });
	assert.equal(status.ready, true);
	assert.deepEqual(globalThis.__dns.map((r) => `${r.name} ${r.content}`).sort(), [
		"acme.test v=spf1 include:_spf.mx.cloudflare.net include:spf.mailjet.com ~all",
		"mailjet._abc.acme.test tok123",
		"mailjet._domainkey.acme.test k=rsa; p=MJ",
	]);
});

test("a domain whose DNS is not on Cloudflare gets the records to add by hand, and a failure is reported per domain", async () => {
	globalThis.__domains = [{ id: "d1", hostname: "manual.test", zoneId: "manual" }, { id: "d2", hostname: "broken.test", zoneId: "z2" }];
	globalThis.__boxes = [];
	globalThis.__dns = [];
	fakeServices([
		[/GET .*\/senders\/domains\/manual\.test$/, () => [200, { domain: "manual.test", authenticated: false, dns_records: { brevo_code: { host_name: "@", type: "TXT", value: "brevo-code:m" } } }]],
		[/PUT .*manual\.test\/authenticate$/, () => [400, { code: "invalid_parameter", message: "not authenticated" }]],
		[/GET .*\/senders\/domains\/broken\.test$/, () => [500, { message: "Brevo is down" }]],
	]);
	const [manual, broken] = await setup.setUpOverflowDomains({}, { id: "brevo", apiKey: "k", enabled: true, dailyLimit: 300 });
	assert.equal(manual.ready, false);
	assert.equal(manual.dnsManaged, false);
	assert.deepEqual(manual.records, [{ type: "TXT", name: "manual.test", value: "brevo-code:m" }]);
	assert.equal(globalThis.__dns.length, 0, "nothing is written to a zone MailOS does not manage");
	assert.equal(broken.ready, false);
	assert.match(broken.error, /Brevo is down/);
});

test("a service still waiting on a domain is skipped for that domain only, and its setup survives saving", () => {
	const [, brevo] = overflow.normalizeOverflow({
		providers: [{ id: "mailjet" }, { id: "brevo", enabled: true, apiKey: "k", setup: { checkedAt: "2026-12-15T10:00:00Z", domains: [{ domain: "acme.test", ready: false, dnsManaged: true, records: [] }, { domain: "other.test", ready: true, dnsManaged: true, records: [] }] } }],
	}).providers;
	assert.equal(brevo.setup.startedAt, "2026-12-15T10:00:00Z");
	assert.equal(overflow.readyFor(brevo, "Acme.test"), false);
	assert.equal(overflow.readyFor(brevo, "other.test"), true);
	assert.equal(overflow.readyFor(brevo, "unchecked.test"), true);
});
