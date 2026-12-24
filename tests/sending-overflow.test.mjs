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
	"drizzle-orm": "export const eq=(c,v)=>({col:c,val:v});export const like=(c,v)=>({col:c,prefix:v.replace(/%$/,'')});export const ne=(c,v)=>({col:c,not:v});export const sql=(strings,...values)=>({add:values[1]});",
	"@/db/schema": "export const appSettings={id:'id',sendingOverflow:'sendingOverflow'};export const sendingProviderUsage={id:'id',day:'day',provider:'provider',sent:'sent',exhaustedAt:'exhaustedAt'};",
	"@/db": `
		const store=()=>globalThis.__usage??=new Map();
		export function getDb(){return {
			select(){const q={from(t){q.t=t;return q;},where(c){q.c=c;return q;},limit(){return Promise.resolve(globalThis.__settings?[{value:globalThis.__settings}]:[]);},then(ok,fail){const rows=[...store().values()].filter(r=>q.c.prefix!==undefined?r.day.startsWith(q.c.prefix):r.day===q.c.val);return Promise.resolve(rows).then(ok,fail);}};return q;},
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

test("settings keep every service, drop unknown ones and fall back to the free-plan limits", () => {
	const settings = overflow.normalizeOverflow({
		enabled: true,
		primaryDailyLimit: -5,
		providers: [{ id: "brevo", enabled: true, apiKey: " xkeysib-1 ", dailyLimit: "250" }, { id: "sendgrid", enabled: true }, { id: "brevo", enabled: false }, { id: "maileroo", enabled: true, apiKey: "old" }],
	});
	assert.equal(settings.primaryDailyLimit, 100);
	assert.deepEqual(settings.providers.map((p) => p.id), ["brevo", "mailjet", "smtp2go", "mailtrap", "mailgun"]);
	assert.equal(settings.providers.find((p) => p.id === "smtp2go").monthlyLimit, 1000);
	// Maileroo was removed: a key saved for it before is dropped, never sent through.
	assert.equal(settings.providers.some((p) => p.id === "maileroo"), false);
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

test("a message with more recipients than any service's limit is refused instead of waiting forever", async () => {
	const attempts = [
		{ key: "resend", dailyLimit: 20, send: ok("resend") },
		{ key: "mailgun", dailyLimit: 0, monthlyLimit: 30, send: ok("mailgun") },
	];
	await assert.rejects(overflow.runOverflow(env, attempts, 40), (error) => /40 recipients/.test(error.message) && !overflow.isDailyLimitError(error));
	assert.equal((await overflow.runOverflow(env, attempts, 25)).provider, "mailgun");
	// Too many for today only: this one can wait.
	await assert.rejects(overflow.runOverflow(env, attempts, 25), overflow.isDailyLimitError);
});

test("Amazon SES at its daily quota holds or moves the mail like the others", async () => {
	const error = new Error("Daily message quota exceeded.");
	assert.equal(overflow.isDailyLimitError(error), true);
	assert.equal(overflow.isDailyLimitError(new Error("Maximum sending rate exceeded.")), false);
	const result = await overflow.runOverflow(env, [
		{ key: "ses", dailyLimit: 0, send: async () => { throw error; } },
		{ key: "brevo", dailyLimit: 300, send: ok("brevo") },
	], 1);
	assert.equal(result.provider, "brevo");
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
	assert.deepEqual(saved.providers.map((p) => p.id).slice(0, 2), ["brevo", "mailjet"]);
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
	"drizzle-orm": "export const eq=(c,v)=>({col:c,val:v});export const like=(c,v)=>({col:c,prefix:v});export const ne=(c,v)=>({ne:v});export const sql=(s,...v)=>({add:v[1]});",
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

// ---- More free services: SMTP2GO, Mailtrap, Mailgun ----

const sample = {
	from: "Support <support@example.com>",
	to: ["Ann <ann@example.org>"],
	cc: ["bob@example.org"],
	subject: "Hello",
	text: "Hi",
	html: "<p>Hi <img src=\"cid:logo1\"></p>",
	headers: { "In-Reply-To": "<a@b>", "Content-Type": "text/html", "X-Campaign": "c1" },
	attachments: [
		{ filename: "logo.png", type: "image/png", content: new Uint8Array([1, 2]).buffer, disposition: "inline", contentId: "<logo1>" },
		{ filename: "a.pdf", type: "application/pdf", content: new Uint8Array([3]).buffer },
	],
};

test("SMTP2GO gets the sender with its name, custom headers it accepts, and inline images named after their cid", () => {
	const body = overflow.smtp2goPayload(sample);
	assert.equal(body.sender, "Support <support@example.com>");
	assert.deepEqual(body.custom_headers, [{ header: "In-Reply-To", value: "<a@b>" }, { header: "X-Campaign", value: "c1" }]);
	assert.equal(body.inlines[0].filename, "logo1");
	assert.equal(body.attachments[0].filename, "a.pdf");
	assert.equal(body.html_body, sample.html);
});

test("Mailtrap gets people as objects and keeps inline images inline", () => {
	const trap = overflow.mailtrapPayload(sample);
	assert.deepEqual(trap.from, { email: "support@example.com", name: "Support" });
	assert.deepEqual(trap.cc, [{ email: "bob@example.org" }]);
	assert.equal(trap.headers["Content-Type"], undefined);
	assert.deepEqual(trap.attachments.map((a) => [a.disposition, a.content_id]), [["inline", "logo1"], ["attachment", undefined]]);
});

test("Mailgun gets form fields with h: headers and sends through the sender's domain in its region", async () => {
	const form = overflow.mailgunForm(sample);
	assert.deepEqual(form.getAll("to"), ["Ann <ann@example.org>"]);
	assert.equal(form.get("h:In-Reply-To"), "<a@b>");
	assert.equal(form.get("h:Content-Type"), null);
	assert.equal(form.getAll("inline").length, 1);
	const seen = [];
	globalThis.fetch = async (url) => { seen.push(String(url)); return new Response(JSON.stringify({ id: "<x@mg>" }), { status: 200 }); };
	await overflow.sendWithMailgun("key", "eu", sample, "<m@id>");
	assert.deepEqual(seen, ["https://api.eu.mailgun.net/v3/example.com/messages"]);
});

test("SMTP2GO's 200 answer with a failed recipient is an error, and a quota answer moves the mail on", async () => {
	globalThis.fetch = async () => new Response(JSON.stringify({ data: { succeeded: 0, failed: 1, failures: ["bad"] } }), { status: 200 });
	await assert.rejects(overflow.sendWithSmtp2go("k", sample, "<m@id>"), (error) => !(error instanceof overflow.ProviderQuotaError));
	globalThis.fetch = async () => new Response(JSON.stringify({ errors: ["You have reached your monthly sending limit"] }), { status: 403 });
	await assert.rejects(overflow.sendWithMailtrap("k", sample, "<m@id>"), overflow.ProviderQuotaError);
});

test("a service with a monthly cap is skipped once this month's total would pass it", async () => {
	await overflow.recordSent(env, "smtp2go", 990, "2026-12-01");
	const usage = await overflow.getUsage(env, "2026-12-16");
	assert.equal(usage.smtp2go.sentMonth, 990);
	assert.equal(usage.smtp2go.sent, 0);
	assert.equal(overflow.hasRoom(usage.smtp2go, 200, 5, 1000), true);
	assert.equal(overflow.hasRoom(usage.smtp2go, 200, 20, 1000), false);
	assert.equal(overflow.hasRoom(usage.smtp2go, 200, 20, 0), true);
});

test("key checks: a 401 means a wrong key, a 200 a good one, no answer unknown", async () => {
	globalThis.fetch = async () => new Response("{}", { status: 401 });
	assert.equal(await overflow.checkOverflowKey("smtp2go", { apiKey: "x" }), false);
	globalThis.fetch = async () => new Response("[]", { status: 200 });
	assert.equal(await overflow.checkOverflowKey("mailtrap", { apiKey: "x" }), true);
	globalThis.fetch = async () => { throw new Error("offline"); };
	assert.equal(await overflow.checkOverflowKey("mailgun", { apiKey: "x" }), null);
});

test("service records: TXT keys and CNAME targets are published, root SPF is merged, MX is never touched", () => {
	const { records, spf } = setup.serviceRecords([
		{ type: "TXT", name: "example.com", value: "v=spf1 include:mailgun.org ~all" },
		{ type: "TXT", name: "pic._domainkey", value: "k=rsa; p=MIGf" },
		{ type: "MX", name: "example.com", value: "mxa.mailgun.org" },
		{ name: "em123", value: "return.smtp2go.net" },
	], "example.com");
	assert.deepEqual(spf, ["mailgun.org"]);
	assert.deepEqual(records, [
		{ type: "TXT", name: "pic._domainkey.example.com", value: "k=rsa; p=MIGf" },
		{ type: "CNAME", name: "em123.example.com", value: "return.smtp2go.net" },
	]);
	assert.deepEqual(setup.smtp2goRecords({ dkim_selector: "s123", dkim_value: "dkim.smtp2go.net", rpath_selector: "em123", rpath_value: "return.smtp2go.net" }, "example.com"), [
		{ type: "CNAME", name: "s123._domainkey.example.com", value: "dkim.smtp2go.net" },
		{ type: "CNAME", name: "em123.example.com", value: "return.smtp2go.net" },
	]);
	// Mailgun's tracking CNAME stays out; only its SPF and DKIM are used.
	const mg = setup.mailgunRecords({ sending_dns_records: [
		{ record_type: "TXT", name: "example.com", value: "v=spf1 include:mailgun.org ~all" },
		{ record_type: "TXT", name: "k1._domainkey.example.com", value: "k=rsa; p=AB" },
		{ record_type: "CNAME", name: "email.example.com", value: "mailgun.org" },
	] }, "example.com");
	assert.deepEqual(mg.records.map((r) => r.name), ["k1._domainkey.example.com"]);
	assert.deepEqual(mg.spf, ["mailgun.org"]);
});

test("a pasted SMTP2GO key adds the domain, publishes its DKIM and return-path records and asks SMTP2GO to verify", async () => {
	globalThis.__domains = [{ id: "d1", hostname: "example.com", zoneId: "z1" }];
	globalThis.__boxes = [];
	globalThis.__dns = [];
	const domainEntry = (verified) => ({ data: { domains: [{ domain: { fulldomain: "example.com", dkim_selector: "s9", dkim_value: "dkim.smtp2go.net", dkim_verified: verified, rpath_selector: "em9", rpath_value: "return.smtp2go.net", rpath_verified: verified } }] } });
	const calls = fakeServices([
		[/POST .*\/domain\/view/, () => [200, { data: { domains: [] } }]],
		[/POST .*\/domain\/add/, () => [200, domainEntry(false)]],
		[/POST .*\/domain\/verify/, () => [200, domainEntry(true)]],
	]);
	const [status] = await setup.setUpOverflowDomains(env, { id: "smtp2go", enabled: true, apiKey: "api-1", dailyLimit: 200, monthlyLimit: 1000 });
	assert.equal(status.ready, true);
	assert.deepEqual(globalThis.__dns.map((r) => `${r.type} ${r.name} ${r.content}`), ["CNAME s9._domainkey.example.com dkim.smtp2go.net", "CNAME em9.example.com return.smtp2go.net"]);
	assert.ok(calls.some((c) => c.endsWith("/domain/verify")));
});

test("a pasted Mailgun key finds the domain in the EU region, publishes SPF and DKIM, and remembers the region", async () => {
	globalThis.__domains = [{ id: "d1", hostname: "example.com", zoneId: "z1" }];
	globalThis.__boxes = [];
	globalThis.__dns = [{ id: "spf", type: "TXT", name: "example.com", content: "v=spf1 include:_spf.mx.cloudflare.net ~all" }];
	const body = (state) => ({ domain: { name: "example.com", state }, sending_dns_records: [
		{ record_type: "TXT", name: "example.com", value: "v=spf1 include:mailgun.org ~all" },
		{ record_type: "TXT", name: "k1._domainkey.example.com", value: "k=rsa; p=AB" },
	], receiving_dns_records: [{ record_type: "MX", value: "mxa.eu.mailgun.org" }] });
	fakeServices([
		[/GET https:\/\/api\.mailgun\.net\/v4\/domains\/example\.com$/, () => [404, { message: "Domain not found" }]],
		[/GET https:\/\/api\.eu\.mailgun\.net\/v4\/domains\/example\.com$/, () => [200, body("unverified")]],
		[/PUT https:\/\/api\.eu\.mailgun\.net\/v4\/domains\/example\.com\/verify/, () => [200, body("active")]],
	]);
	const provider = { id: "mailgun", enabled: true, apiKey: "key-1", dailyLimit: 100, monthlyLimit: 3000 };
	const [status] = await setup.setUpOverflowDomains(env, provider);
	assert.equal(status.ready, true);
	assert.equal(provider.region, "eu");
	assert.equal(globalThis.__dns.find((r) => r.id === "spf").content, "v=spf1 include:_spf.mx.cloudflare.net include:mailgun.org ~all");
	assert.ok(globalThis.__dns.some((r) => r.name === "k1._domainkey.example.com"));
	assert.ok(!globalThis.__dns.some((r) => r.type === "MX"));
});

test("a pasted Mailtrap token adds the sending domain to its account and publishes the records it lists", async () => {
	globalThis.__domains = [{ id: "d1", hostname: "example.com", zoneId: "z1" }];
	globalThis.__boxes = [];
	globalThis.__dns = [];
	const calls = fakeServices([
		[/GET https:\/\/mailtrap\.io\/api\/accounts$/, () => [200, [{ id: 42, name: "Me" }]]],
		[/GET .*\/accounts\/42\/sending_domains$/, () => [200, []]],
		[/POST .*\/accounts\/42\/sending_domains$/, () => [200, { id: 7, domain_name: "example.com", dns_verified: false, dns_records: [
			{ name: "mt07", type: "CNAME", value: "smtp.mailtrap.live" },
			{ name: "rwmt1._domainkey", type: "CNAME", value: "rwmt1.dkim.smtp.mailtrap.live" },
			{ name: "_dmarc", type: "TXT", value: "v=DMARC1; p=none" },
		] }]],
	]);
	const [status] = await setup.setUpOverflowDomains(env, { id: "mailtrap", enabled: true, apiKey: "tok", dailyLimit: 150, monthlyLimit: 4000 });
	assert.equal(status.ready, false);
	assert.equal(status.dnsManaged, true);
	assert.deepEqual(globalThis.__dns.map((r) => r.name), ["mt07.example.com", "rwmt1._domainkey.example.com", "_dmarc.example.com"]);
	assert.ok(calls.includes("POST https://mailtrap.io/api/accounts/42/sending_domains"));
});

