// Runs after every build, on the config that is deployed (dist/server/wrangler.json).
// wrangler.jsonc names a database and a bucket so that Cloudflare's Deploy button can offer them. An update can put that
// file in place of an installation's own config. If the installed database has another name, Wrangler would create a new,
// empty one and connect that. Without a name Wrangler keeps what the deployed Worker already uses, and creates storage
// only for a Worker that has none. A config with a database_id says exactly what it wants and stays as it is.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function keepDeployedStorage(config, workerName) {
	const databases = config.d1_databases ?? [];
	if (!databases.length || databases.some((item) => item.database_id)) return config;
	const next = structuredClone(config);
	for (const item of next.d1_databases) delete item.database_name;
	for (const item of next.r2_buckets ?? []) delete item.bucket_name;
	// Workers Builds deploys under the connected Worker's name; mail routing has to point at that Worker too.
	if (workerName && next.vars?.CF_EMAIL_WORKER_NAME) next.vars.CF_EMAIL_WORKER_NAME = workerName;
	return next;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	const path = process.argv[2] ?? "dist/server/wrangler.json";
	if (existsSync(path)) {
		const config = JSON.parse(readFileSync(path, "utf8"));
		writeFileSync(path, JSON.stringify(keepDeployedStorage(config, process.env.WRANGLER_CI_OVERRIDE_NAME)));
	}
}
