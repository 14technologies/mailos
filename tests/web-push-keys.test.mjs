import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-push-keys-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

await build({
	entryPoints: { keys: join(root, "src/lib/push/vapid-keys.ts"), bucket: join(root, "server/runtime/file-bucket.ts"), b2: join(root, "src/lib/storage/b2-bucket.ts") },
	outdir: outDir,
	outExtension: { ".js": ".mjs" },
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	external: ["better-sqlite3", "drizzle-orm", "drizzle-orm/*"],
	logLevel: "silent",
});
const { openFileBucket } = await import(pathToFileURL(join(outDir, "bucket.mjs")).href);
const { B2Bucket } = await import(pathToFileURL(join(outDir, "b2.mjs")).href);
let servers = 0;
/** Each import is its own module instance with its own cache, like another server. */
const newServer = () => import(`${pathToFileURL(join(outDir, "keys.mjs")).href}?server=${++servers}`);
const newEnv = (extra = {}) => ({ BUCKET: openFileBucket(join(outDir, `blobs-${crypto.randomUUID()}`)), APP_URL: "https://mail.example.com", ...extra });
const bytes = (value) => Buffer.from(value, "base64url");

test("the first use makes a usable key pair and keeps it", async () => {
	const env = newEnv();
	const config = await (await newServer()).getVapidConfig(env);
	assert.equal(config.subject, "https://mail.example.com");
	assert.equal(bytes(config.publicKey).length, 65);
	const key = await crypto.subtle.importKey("jwk", {
		kty: "EC", crv: "P-256", d: config.privateKey,
		x: bytes(config.publicKey).subarray(1, 33).toString("base64url"), y: bytes(config.publicKey).subarray(33).toString("base64url"),
	}, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
	assert.equal(key.type, "private");
	assert.deepEqual(await (await newServer()).getVapidConfig(env), config, "after a restart");
});

test("servers that start together end up with one pair", async () => {
	const env = newEnv();
	const all = await Promise.all((await Promise.all(Array.from({ length: 6 }, newServer))).map((server) => server.getVapidConfig(env)));
	assert.equal(new Set(all.map((config) => config.publicKey)).size, 1);
	assert.equal(new Set(all.map((config) => config.privateKey)).size, 1);
});

test("keys set on the deployment win and nothing is stored", async () => {
	const made = await (await newServer()).getVapidConfig(newEnv());
	const env = newEnv({ VAPID_PUBLIC_KEY: made.publicKey, VAPID_PRIVATE_KEY: made.privateKey, VAPID_SUBJECT: "mailto:it@example.com" });
	assert.deepEqual(await (await newServer()).getVapidConfig(env), { ...made, subject: "mailto:it@example.com" });
	assert.equal(await env.BUCKET.get("config/web-push-keys"), null);
});

test("storage trouble means no push, never an error", async () => {
	const env = newEnv({ BUCKET: { get: async () => { throw new Error("offline"); } } });
	assert.equal(await (await newServer()).getVapidConfig(env), null);
});

test("S3-compatible storage only creates, and falls back where conditional writes are unknown", async (t) => {
	const objects = new Map();
	let conditional = true;
	t.mock.method(globalThis, "fetch", async (url, init) => {
		const key = new URL(url).pathname;
		if (init.method === "HEAD") return new Response(null, { status: objects.has(key) ? 200 : 404 });
		if (init.headers["If-None-Match"] ?? new Headers(init.headers).get("if-none-match")) {
			if (!conditional) return new Response("<Error><Code>NotImplemented</Code></Error>", { status: 501 });
			if (objects.has(key)) return new Response("<Error><Code>PreconditionFailed</Code></Error>", { status: 412 });
		}
		objects.set(key, Buffer.from(init.body).toString());
		return new Response(null, { status: 200 });
	});
	const bucket = new B2Bucket({ keyId: "k", applicationKey: "s", bucket: "b", endpoint: "s3.eu-west-1.amazonaws.com", region: "eu-west-1" });
	const onlyIf = new Headers({ "If-None-Match": "*" });
	for (const mode of [true, false]) {
		conditional = mode;
		assert.ok(await bucket.put(`one-${mode}`, "first", { onlyIf }));
		assert.equal(await bucket.put(`one-${mode}`, "second", { onlyIf }), null);
		assert.equal(objects.get(`/one-${mode}`), "first");
	}
});

test("a stored pair survives a download that breaks off, an unusable file is replaced", async () => {
	const env = newEnv();
	const config = await (await newServer()).getVapidConfig(env);
	const { BUCKET } = env;
	const broken = { put: BUCKET.put.bind(BUCKET), get: async () => { const fail = async () => { throw new Error("connection lost"); }; return { json: fail, text: fail }; } };
	assert.equal(await (await newServer()).getVapidConfig({ ...env, BUCKET: broken }), null);
	assert.deepEqual(await (await newServer()).getVapidConfig(env), config, "browsers stay subscribed");
	await BUCKET.put("config/web-push-keys", "{");
	assert.equal(bytes((await (await newServer()).getVapidConfig(env)).publicKey).length, 65);
});
