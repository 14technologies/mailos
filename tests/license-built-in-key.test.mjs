import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "license-key-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	entryPoints: [join(root, "src/lib/licenses/fourteen.ts")],
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	logLevel: "silent",
});
const { readFourteenConfig } = await import(pathToFileURL(join(directory, "entry.mjs")).href);

test("licences work with no Worker variables: built-in store key and server", () => {
	const config = readFourteenConfig({});
	assert.equal(config.server, "https://14technologies.com");
	assert.equal(config.publicKey.length, 32);
	assert.equal(Buffer.from(config.publicKey).toString("base64"), "ZkYXlff5EQlWk1TB2UTWIkIKuUkWKGFREzPQaRTNF7U=");
});

test("a self-run store can still override the key and server", () => {
	const own = Buffer.alloc(32, 7).toString("base64");
	const config = readFourteenConfig({ FOURTEEN_LICENSE_PUBLIC_KEY: own, FOURTEEN_LICENSE_SERVER: "https://store.example/" });
	assert.equal(Buffer.from(config.publicKey).toString("base64"), own);
	assert.equal(config.server, "https://store.example");
});

test("a malformed override is still rejected", () => {
	assert.throws(() => readFourteenConfig({ FOURTEEN_LICENSE_PUBLIC_KEY: "abc=" }), /not a valid Ed25519 public key/);
});
