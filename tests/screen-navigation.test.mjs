import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-screen-navigation-"));
after(() => rmSync(directory, { recursive: true, force: true }));

// A small browser: a location, and a history whose back() reports popstate like the real one.
let popstate;
let backs = 0;
const entries = ["/inbox"];
globalThis.window = {
	location: { pathname: "/inbox" },
	addEventListener: (type, listener) => { if (type === "popstate") popstate = listener; },
	history: { back() { backs += 1; entries.pop(); window.location.pathname = entries.at(-1); popstate(); } },
};
await build({
	stdin: {
		contents: `export * from "./src/lib/back-stack.ts"; export { getScreenMotion } from "./src/components/screen-motion.ts";`,
		resolveDir: root,
		sourcefile: "screen-navigation-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node24",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	logLevel: "silent",
});
const { parentPath, noteVisit, goBackInApp, isGoingBack, setBackNavigator, getScreenMotion } = await import(pathToFileURL(join(directory, "entry.mjs")).href);
const open = (path) => { entries.push(path); window.location.pathname = path; noteVisit(path); };

test("every screen except the inbox and sign-in has somewhere to go back to", () => {
	const up = {
		"/inbox": null, "/login": null, "/": null,
		"/inbox/msg_1": "/inbox", "/folders/f1/msg_1": "/folders/f1", "/sent": "/inbox",
		"/campaigns": "/inbox", "/campaigns/new": "/campaigns", "/campaigns/cmp_1": "/campaigns",
		"/contacts": "/inbox", "/contacts/new": "/contacts",
		"/settings/account": "/inbox", "/settings/mailboxes": "/inbox", "/settings/mailboxes/mbx_1": "/settings/mailboxes",
		"/admin": "/inbox", "/domains": "/admin", "/mailboxes/mbx_1": "/mailboxes",
		"/accounts/usr_1": "/accounts", "/accounts/usr_1/permissions": "/accounts/usr_1",
		"/calendar": "/inbox", "/drive": "/inbox",
		// The mail assistant's review pages share a first word with the admin's Agent page.
		"/agent/review/r1": "/inbox",
	};
	for (const [path, expected] of Object.entries(up)) assert.equal(parentPath(path), expected, path);
});

test("Back returns to the previous screen, and the arriving screen knows it is a step back", () => {
	noteVisit("/inbox");
	open("/campaigns");
	assert.equal(isGoingBack(), false);
	open("/campaigns/new");
	assert.equal(goBackInApp(), true);
	assert.equal(window.location.pathname, "/campaigns");
	assert.equal(isGoingBack(), true);
	noteVisit("/campaigns/new"); // the screen being left renders once more
	assert.equal(isGoingBack(), true);
	noteVisit("/campaigns");
	assert.equal(isGoingBack(), false);
	assert.equal(backs, 1);
});

test("a step inside one page is not mistaken for going back a screen", () => {
	open("/drive");
	entries.push("/drive");
	window.history.back();
	assert.equal(window.location.pathname, "/drive");
	assert.equal(isGoingBack(), false);
});

test("opened directly, Back goes one level up", () => {
	let went = null;
	setBackNavigator((path) => { went = path; });
	window.location.pathname = "/contacts/new"; // never noted, as after a reload
	assert.equal(goBackInApp(), true);
	assert.equal(went, "/contacts");
	assert.equal(isGoingBack(), true);
	noteVisit("/contacts");
	assert.equal(isGoingBack(), false);
});

test("phones push new screens, pop on back, and switch tabs without a slide", () => {
	assert.equal(getScreenMotion(null, "/settings/account", false), null);
	assert.equal(getScreenMotion("/inbox", "/settings/account", false), "push");
	assert.equal(getScreenMotion("/settings/account", "/inbox", true), "pop");
	assert.equal(getScreenMotion("/inbox", "/campaigns", false), null);
	assert.equal(getScreenMotion("/campaigns", "/campaigns/new", false), "push");
	// The message reader animates itself.
	assert.equal(getScreenMotion("/inbox", "/inbox/msg_1", false), null);
	assert.equal(getScreenMotion("/inbox/msg_1", "/inbox", true), null);
	assert.equal(getScreenMotion("/inbox/msg_1", "/contacts/new", false), "push");
});
