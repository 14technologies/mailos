/**
 * A Cloudflare API token pasted into MailOS during setup, so owners never have to open the
 * Worker's "Variables and Secrets" page. A `CF_TOKEN` (or `CF_API_KEY` + `CF_EMAIL`) set on the
 * deployment always wins; the stored token is only used when neither is configured.
 *
 * It lives in the installation's private bucket next to the signing secret. `getEnv()` is
 * synchronous, so each entry point awaits `loadStoredCloudflareToken()` first and every later
 * `getEnv()` in that isolate reads the cached value.
 */

export const STORED_CF_TOKEN_KEY = "config/cloudflare-token";
/** Marks an env whose CF_TOKEN came from the bucket, so it is never reused as a signing secret. */
export const STORED_TOKEN_MARKER = "MAILOS_CF_TOKEN_FROM_APP";

const REFRESH_MS = 5 * 60_000;
const EMPTY_REFRESH_MS = 30_000;

let cached: { token: string | null; at: number } | null = null;

/** The example value older versions shipped in .dev.vars.example. Cloudflare's deploy page offered it as the default. */
const PLACEHOLDER_TOKEN = "your_api_token_with_zone_email_permissions";

function isPlaceholderToken(env: CloudflareEnv): boolean {
	return env.CF_TOKEN?.trim() === PLACEHOLDER_TOKEN;
}

function hasDeploymentCredentials(env: CloudflareEnv): boolean {
	return (!!env.CF_TOKEN?.trim() && !isPlaceholderToken(env)) || (!!env.CF_API_KEY?.trim() && !!env.CF_EMAIL?.trim());
}

/** Reads the stored token into this isolate's cache. Never throws: a missing bucket means "none". */
export async function loadStoredCloudflareToken(env: CloudflareEnv): Promise<string | null> {
	if (hasDeploymentCredentials(env) || !env.BUCKET) return null;
	const now = Date.now();
	if (cached && now - cached.at < (cached.token ? REFRESH_MS : EMPTY_REFRESH_MS)) return cached.token;
	try {
		const object = await env.BUCKET.get(STORED_CF_TOKEN_KEY);
		const token = object ? (await object.text()).trim() || null : null;
		cached = { token, at: now };
	} catch {
		cached = { token: cached?.token ?? null, at: now };
	}
	return cached.token;
}

export async function saveStoredCloudflareToken(env: CloudflareEnv, token: string): Promise<void> {
	await env.BUCKET.put(STORED_CF_TOKEN_KEY, token.trim());
	cached = { token: token.trim(), at: Date.now() };
}

export function hasStoredCloudflareToken(): boolean {
	return !!cached?.token;
}

const proxies = new WeakMap<CloudflareEnv, CloudflareEnv>();

/** Adds the stored token as CF_TOKEN when the deployment has no Cloudflare credentials of its own. */
export function withStoredCloudflareToken(env: CloudflareEnv): CloudflareEnv {
	const placeholder = isPlaceholderToken(env);
	if ((!cached?.token && !placeholder) || hasDeploymentCredentials(env)) return env;
	const existing = proxies.get(env);
	if (existing) return existing;
	// Read the cache on every access so a token saved later in this isolate applies at once.
	const proxy = new Proxy(env, {
		get(target, property) {
			if (property === "CF_TOKEN") return cached?.token ?? (placeholder ? undefined : Reflect.get(target, property));
			if (property === STORED_TOKEN_MARKER) return !!cached?.token;
			return Reflect.get(target, property);
		},
	});
	proxies.set(env, proxy);
	return proxy;
}

/** The token set on the deployment itself. Undefined for one pasted in the app (it can be replaced) and for the public example value. */
export function getDeploymentCloudflareToken(env: CloudflareEnv): string | undefined {
	return isStoredCloudflareToken(env) || isPlaceholderToken(env) ? undefined : env.CF_TOKEN;
}

export function isStoredCloudflareToken(env: CloudflareEnv): boolean {
	return (env as unknown as Record<string, unknown>)[STORED_TOKEN_MARKER] === true;
}
