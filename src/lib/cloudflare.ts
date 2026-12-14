import { env } from "cloudflare:workers";
import { getNodeEnv } from "@/lib/runtime";
import { withDatabase } from "@/db/with-database";
import { withStorage } from "@/lib/storage";
import { withStoredCloudflareToken } from "@/lib/setup/stored-cloudflare-token";

export function getEnv(): CloudflareEnv {
	return withStoredCloudflareToken(withDatabase(withStorage(getNodeEnv() ?? (env as CloudflareEnv))));
}

export async function getEnvAsync(): Promise<CloudflareEnv> {
	return getEnv();
}
