import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({ entryPoints: ["src/lib/setup/stored-cloudflare-token.ts"], bundle: true, write: false, format: "esm", platform: "neutral" });
const store = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);

const EXAMPLE = "your_api_token_with_zone_email_permissions";

test("the example token from older .dev.vars.example files counts as no token", async () => {
	const bucket = new Map();
	const env = { CF_TOKEN: EXAMPLE, BUCKET: { get: async (key) => (bucket.has(key) ? { text: async () => bucket.get(key) } : null), put: async (key, value) => void bucket.set(key, value) } };
	assert.equal(store.withStoredCloudflareToken(env).CF_TOKEN, undefined);
	assert.equal(store.getDeploymentCloudflareToken(env), undefined);
	await store.saveStoredCloudflareToken(env, "pasted-in-setup");
	assert.equal(store.withStoredCloudflareToken(env).CF_TOKEN, "pasted-in-setup");
	assert.equal(store.isStoredCloudflareToken(store.withStoredCloudflareToken(env)), true);
	const real = { ...env, CF_TOKEN: "real" };
	assert.equal(store.withStoredCloudflareToken(real).CF_TOKEN, "real");
	assert.equal(store.getDeploymentCloudflareToken(real), "real");
});
