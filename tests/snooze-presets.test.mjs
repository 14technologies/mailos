import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-snooze-"));
await build({
	entryPoints: [join(root, "src/components/messages/message-list-row-actions-utils.ts")],
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	logLevel: "silent",
});
process.env.TZ = "UTC";
const { getSnoozePresets } = await import(pathToFileURL(join(directory, "entry.mjs")).href);
rmSync(directory, { recursive: true, force: true });

const presets = (now) => getSnoozePresets(new Date(now)).map(({ labelKey, value }) => [labelKey, value]);

test("snooze offers later today, tomorrow at 8:00 and Monday at 8:00", () => {
	// 2026-12-23 is a Wednesday.
	assert.deepEqual(presets("2026-12-23T10:15:00Z"), [
		["schedule.laterToday", "2026-12-23T13:15"],
		["snooze.tomorrow", "2026-12-24T08:00"],
		["snooze.nextWeek", "2026-12-28T08:00"],
	]);
});

test("late in the evening the first choice no longer says today", () => {
	assert.deepEqual(presets("2026-12-23T22:30:00Z")[0], ["schedule.in3Hours", "2026-12-24T01:30"]);
});

test("next week is never tomorrow or today", () => {
	assert.deepEqual(presets("2026-12-27T10:00:00Z").slice(1), [["snooze.tomorrow", "2026-12-28T08:00"], ["snooze.nextWeek", "2027-01-04T08:00"]]);
	assert.equal(presets("2026-12-28T10:00:00Z")[2][1], "2027-01-04T08:00");
});
