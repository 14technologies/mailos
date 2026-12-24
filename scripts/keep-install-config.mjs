// "Update MailOS" replaces an installation's files with the newest source. Its wrangler.jsonc says which database, bucket,
// queues and address belong to it, so those are carried over into the new config; everything else (new bindings, cron
// times, limits) comes from the update. Used by .github/workflows/deploy-update.yml:
//   node scripts/keep-install-config.mjs <the installation's config> <the new config, rewritten in place>
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** JSON with comments and trailing commas, as wrangler reads it. */
export function parseJsonc(text) {
	const withoutComments = text.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (part) => (part[0] === '"' ? part : ""));
	const withoutCommas = withoutComments.replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, (part) => (part[0] === '"' ? part : ""));
	return JSON.parse(withoutCommas);
}

const byBinding = (list) => new Map((list ?? []).map((item) => [item.binding, item]));

export function keepInstallConfig(installed, updated) {
	const next = structuredClone(updated);
	// Settings only an installation has (address, account, region) and its own choices win.
	for (const key of ["name", "account_id", "routes", "route", "workers_dev", "preview_urls", "placement", "limits", "logpush", "tail_consumers"]) {
		if (installed[key] !== undefined) next[key] = installed[key];
	}
	next.vars = { ...updated.vars, ...installed.vars };

	for (const key of ["d1_databases", "r2_buckets", "kv_namespaces", "hyperdrive"]) {
		const own = byBinding(installed[key]);
		if (!own.size) continue;
		const merged = (updated[key] ?? []).map((item) => ({ ...item, ...own.get(item.binding), ...(item.migrations_dir ? { migrations_dir: item.migrations_dir } : {}) }));
		const known = byBinding(updated[key]);
		next[key] = [...merged, ...[...own.values()].filter((item) => !known.has(item.binding))];
	}

	const ownProducers = byBinding(installed.queues?.producers);
	if (ownProducers.size && updated.queues) {
		const renamed = new Map();
		next.queues.producers = (updated.queues.producers ?? []).map((item) => {
			const queue = ownProducers.get(item.binding)?.queue ?? item.queue;
			renamed.set(item.queue, queue);
			return { ...item, queue };
		});
		next.queues.consumers = (updated.queues.consumers ?? []).map((item) => ({ ...item, queue: renamed.get(item.queue) ?? item.queue }));
	}
	if (installed.services?.length) next.services = installed.services;

	// Cloudflare refuses a config whose Durable Object history does not continue the one already deployed.
	const tags = new Set((installed.migrations ?? []).map((item) => item.tag));
	if (tags.size) next.migrations = [...installed.migrations, ...(updated.migrations ?? []).filter((item) => !tags.has(item.tag))];
	return next;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	const [installedPath, updatedPath] = process.argv.slice(2);
	const merged = keepInstallConfig(parseJsonc(readFileSync(installedPath, "utf8")), parseJsonc(readFileSync(updatedPath, "utf8")));
	writeFileSync(updatedPath, `// This installation's config. "Update MailOS" keeps its names, database, address and variables.\n${JSON.stringify(merged, null, "\t")}\n`);
	console.log(`Kept the settings of "${merged.name}".`);
}
