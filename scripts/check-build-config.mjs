// Runs before every build. Workers Builds deploys to the Worker it is connected to, whatever name the config has. A
// Worker from before the rename is called "mailflare" and owns "mailflare" storage; built with a config for "mailos" it
// would start with a new, empty database. Stop there: the version that is running stays up with its data.
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseJsonc } from "./keep-install-config.mjs";

const OLD_NAME = "mailflare";

export function buildConfigProblem(env, config) {
	if (env.WRANGLER_CI_OVERRIDE_NAME !== OLD_NAME || config.name === OLD_NAME) return null;
	return `This Worker is "${OLD_NAME}", but wrangler.jsonc is for "${config.name}". Deploying it would connect MailOS to a new, empty database.
Put your own wrangler.jsonc back from this repository's history (the commit before the update), then build again:
  git log --oneline -- wrangler.jsonc
  git checkout <commit before the update> -- wrangler.jsonc
See docs/troubleshooting.md, "The build stops: this Worker is mailflare".`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	const path = existsSync("wrangler.prod.jsonc") ? "wrangler.prod.jsonc" : "wrangler.jsonc";
	const problem = buildConfigProblem(process.env, parseJsonc(readFileSync(path, "utf8")));
	if (problem) {
		console.error(problem);
		process.exit(1);
	}
}
