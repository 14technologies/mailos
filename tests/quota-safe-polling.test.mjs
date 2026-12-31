import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { transform } from "esbuild";
import { parseJsonc } from "../scripts/keep-install-config.mjs";

const source = readFileSync(new URL("../src/lib/visible-polling.ts", import.meta.url), "utf8");
const { code } = await transform(source, { loader: "ts", format: "esm" });
const { startVisiblePolling } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));

test("polling is suspended offline or hidden, resumes when due, never overlaps, and cleans up", async (t) => {
	let now = 0, seq = 1, calls = 0;
	const timers = new Map();
	const fakeDocument = Object.assign(new EventTarget(), { visibilityState: "visible" });
	const fakeWindow = Object.assign(new EventTarget(), {
		setTimeout(fn, delay) { const id = seq++; timers.set(id, { fn, due: now + delay }); return id; },
		clearTimeout(id) { timers.delete(id); },
	});
	const fakeNavigator = { onLine: true };
	for (const [name, value] of Object.entries({ document: fakeDocument, window: fakeWindow, navigator: fakeNavigator })) {
		const original = Object.getOwnPropertyDescriptor(globalThis, name);
		Object.defineProperty(globalThis, name, { configurable: true, value });
		t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
	}
	t.mock.method(Date, "now", () => now);
	async function advance(delta) {
		now += delta;
		for (const [id, timer] of [...timers]) if (timer.due <= now) {
			timers.delete(id);
			void timer.fn();
		}
		await Promise.resolve();
	}
	let complete;
	const stop = startVisiblePolling(() => {
		calls++;
		return new Promise((resolve) => { complete = resolve; });
	}, 1000);
	await advance(999);
	assert.equal(calls, 0);
	fakeDocument.visibilityState = "hidden";
	fakeDocument.dispatchEvent(new Event("visibilitychange"));
	await advance(60000);
	assert.equal(calls, 0);
	assert.equal(timers.size, 0);
	fakeDocument.visibilityState = "visible";
	fakeDocument.dispatchEvent(new Event("visibilitychange"));
	await advance(0);
	assert.equal(calls, 1);
	await advance(5000);
	assert.equal(calls, 1, "a slow poll never overlaps");
	complete();
	await Promise.resolve();
	fakeNavigator.onLine = false;
	fakeWindow.dispatchEvent(new Event("offline"));
	await advance(10000);
	assert.equal(calls, 1);
	fakeNavigator.onLine = true;
	fakeWindow.dispatchEvent(new Event("online"));
	await advance(0);
	assert.equal(calls, 2);
	stop();
	complete();
	await Promise.resolve();
	await advance(10000);
	assert.equal(timers.size, 0);
	assert.equal(calls, 2);
});

test("shipped policy logs five percent of diagnostic invocations, not bodies of every request; static assets remain asset-first", () => {
	const cfg = parseJsonc(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
	assert.equal(cfg.assets.run_worker_first, false);
	assert.equal(cfg.observability.enabled, true);
	assert.equal(cfg.observability.logs.enabled, true);
	assert.equal(cfg.observability.logs.head_sampling_rate, 0.05);
	assert.equal(cfg.observability.logs.invocation_logs, false);
	assert.equal(cfg.observability.redact_query_string, true);
	assert.equal(cfg.observability.traces.enabled, false);
});

test("socket transport keepalive is separate from database revision polling", () => {
	const utils = readFileSync(new URL("../src/hooks/message-realtime-utils.ts", import.meta.url), "utf8");
	const hook = readFileSync(new URL("../src/hooks/use-message-polling.ts", import.meta.url), "utf8");
	const hub = readFileSync(new URL("../src/lib/realtime/hub.ts", import.meta.url), "utf8");
	assert.match(utils, /REALTIME_HEARTBEAT_INTERVAL_MS = 25_000/);
	assert.match(utils, /REALTIME_REVISION_INTERVAL_MS = 60_000/);
	assert.match(utils, /REALTIME_HIDDEN_REVISION_INTERVAL_MS = 120_000/);
	assert.match(hub, /setWebSocketAutoResponse\(new WebSocketRequestResponsePair\("ping", "pong"\)\)/);
	assert.match(hook, /function sendHeartbeat\(\) \{[^}]+socket\.send\("ping"\)/);
	assert.match(hook, /function pollRevision\(\) \{[^}]+socket\.send\(JSON\.stringify\(\{ type: "ping", revision \}\)\)/);
	assert.match(hook, /socket\.onmessage = /);
});
