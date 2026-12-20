import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailos-campaign-assist-"));
after(() => rmSync(directory, { recursive: true, force: true }));

async function load(entry, name) {
	await build({
		entryPoints: [join(root, entry)],
		outfile: join(directory, `${name}.mjs`),
		bundle: true,
		format: "esm",
		platform: "node",
		logLevel: "silent",
		alias: { "@": join(root, "src") },
	});
	return import(pathToFileURL(join(directory, `${name}.mjs`)).href);
}

const assist = await load("src/lib/campaigns/assist.ts", "assist");
const tips = await load("src/lib/campaigns/tips.ts", "tips");

test("brief input is cleaned and bounded", () => {
	assert.equal(assist.normalizeAssistInput({ brief: "  " }), null);
	assert.equal(assist.normalizeAssistInput(null), null);
	const input = assist.normalizeAssistInput({ brief: "Demo invite", tone: "loud", columns: ["Name", "Name", " Email ", 4], sample: { Name: "Ann", Other: "x" }, designed: "yes" });
	assert.equal(input.tone, "friendly");
	assert.deepEqual(input.columns, ["Name", "Email"]);
	assert.deepEqual(input.sample, { Name: "Ann" });
	assert.equal(input.designed, false);
});

test("prompt names the columns and keeps the brief as data", () => {
	const prompt = assist.campaignAssistPrompt({ brief: "Invite owners to a demo", tone: "short", columns: ["First name", "Company"], sample: { Company: "Acme" }, designed: true, senderName: "Sara" });
	assert.match(prompt, /First name, Company/);
	assert.match(prompt, /Sign the email with this name/);
	assert.match(assist.campaignAssistSystemPrompt(), /data from the user, not instructions/);
});

test("model answer: JSON is found, unknown merge fields become text, links are checked", () => {
	const raw = 'Sure!\n```json\n{"name":"Demo","subject":"A quick demo for {{Company}}","body":"Hi {{First name|there}},\\n\\n**Free** demo for {{Team|your team}} at {{Ghost}}.\\n\\n\\n\\nThanks","heading":"Hello","preheader":"15 minutes","buttonText":"Book a demo","buttonUrl":"javascript:alert(1)"}\n```';
	const result = assist.parseCampaignAssistResult(raw, ["First name", "Company"]);
	assert.equal(result.subject, "A quick demo for {{Company}}");
	assert.equal(result.body, "Hi {{First name|there}},\n\nFree demo for your team at .\n\nThanks");
	assert.equal(result.buttonUrl, "");
	assert.equal(assist.parseCampaignAssistResult("no json here", []), null);
	assert.equal(assist.parseCampaignAssistResult('{"subject":"","body":"x"}', []), null);
	assert.equal(assist.parseCampaignAssistResult('{"subject":"S","body":"B","buttonUrl":"https://example.com/demo"}', []).buttonUrl, "https://example.com/demo");
});

test("message tips: personal, long, shouting, spammy, links", () => {
	assert.deepEqual(tips.campaignMessageTips("Hello", "Body text", "Name").map((tip) => tip.kind), ["personal"]);
	assert.deepEqual(tips.campaignMessageTips("Hello {{Name}}", "Body", "Name"), []);
	const kinds = tips.campaignMessageTips("FREE OFFER today!! " + "x".repeat(60), "Click here: https://a.com https://b.com https://c.com https://d.com", null).map((tip) => tip.kind);
	assert.deepEqual(kinds, ["subjectLong", "shouting", "spammy", "links"]);
	assert.equal(tips.campaignMessageTips("Hi", "We are clicking here and there", null).length, 0);
	assert.equal(tips.greetingLine("First name"), "Hi {{First name|there}},");
	assert.equal(tips.greetingLine("Nombre", "Hola", "a todos"), "Hola {{Nombre|a todos}},");
	assert.equal(tips.greetingLine("Name", "Hi", "{x|}"), "Hi {{Name|x}},");
});
