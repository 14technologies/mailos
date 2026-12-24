import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after, afterEach } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-gravatar-"));
const realFetch = globalThis.fetch;
after(() => rmSync(directory, { recursive: true, force: true }));
afterEach(() => { globalThis.fetch = realFetch; });

await build({
	entryPoints: [join(root, "src/lib/contacts/gravatar.ts")],
	outfile: join(directory, "gravatar.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	alias: { "@": join(root, "src") },
	logLevel: "silent",
});
const { getGravatarResponse } = await import(pathToFileURL(join(directory, "gravatar.mjs")).href);

/** Answers every request with `respond` and records the addresses asked for. */
function stubFetch(respond) {
	const urls = [];
	globalThis.fetch = async (url) => { urls.push(String(url)); return respond(); };
	return urls;
}

test("the address never chooses where the server connects to, and Gravatar only sees its hash", async () => {
	for (const address of ["Anna@Example.org", "x@169.254.169.254/../../latest?d=http://localhost#", "a@b.c\r\nHost: evil.example"]) {
		const urls = stubFetch(() => new Response(null, { status: 404 }));
		const response = await getGravatarResponse(address);
		assert.equal(response.status, 404);
		const hash = createHash("sha256").update(address.trim().toLowerCase()).digest("hex");
		assert.deepEqual(urls, [`https://gravatar.com/avatar/${hash}?s=160&d=404&r=g`]);
	}
});

test("a photo is passed on without Gravatar's own headers, for the reader's browser only", async () => {
	stubFetch(() => new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/PNG; charset=binary", "Set-Cookie": "track=1", "Cache-Control": "public, max-age=300" } }));
	const response = await getGravatarResponse("anna@example.org");
	assert.equal(response.status, 200);
	assert.equal(response.headers.get("Content-Type"), "image/png");
	assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
	assert.match(response.headers.get("Content-Security-Policy"), /default-src 'none'/);
	assert.equal(response.headers.get("Cache-Control"), "private, max-age=86400");
	assert.equal(response.headers.get("Set-Cookie"), null);
	assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3]);
});

test("anything that is not a small photo is refused, and an outage is only remembered for minutes", async () => {
	const refused = [
		() => new Response("<script>alert(1)</script>", { headers: { "Content-Type": "text/html" } }),
		() => new Response("<svg xmlns='http://www.w3.org/2000/svg'/>", { headers: { "Content-Type": "image/svg+xml" } }),
		() => new Response(new Uint8Array(2 * 1024 * 1024 + 1), { headers: { "Content-Type": "image/png" } }),
		() => new Response(new Uint8Array([1]), { status: 429, headers: { "Content-Type": "image/png" } }),
		() => { throw new Error("timeout"); },
	];
	for (const respond of refused) {
		stubFetch(respond);
		const response = await getGravatarResponse("anna@example.org");
		assert.equal(response.status, 404);
		assert.equal(response.headers.get("Cache-Control"), "private, max-age=300");
	}
	stubFetch(() => new Response(null, { status: 404 }));
	assert.equal((await getGravatarResponse("anna@example.org")).headers.get("Cache-Control"), "private, max-age=86400");
});
