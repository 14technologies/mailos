import { getEnv } from "@/lib/cloudflare";
import { getPublicSenderLogoFile } from "@/lib/domains/sender-logo";

export const dynamic = "force-dynamic";

const FILE_RE = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)\.(svg|pem)$/;

/**
 * Public sender logo (BIMI) files: `/bimi/<domain>.svg` and the optional mark
 * certificate `/bimi/<domain>.pem`. Inboxes fetch these without signing in,
 * so they carry no user data, only what the domain owner uploaded.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
	const { file } = await params;
	const match = FILE_RE.exec(decodeURIComponent(file).toLowerCase());
	if (!match) return new Response("Not found", { status: 404 });
	const [, hostname, extension] = match;
	const object = await getPublicSenderLogoFile(getEnv(), hostname, extension === "svg" ? "logo" : "certificate");
	if (!object) return new Response("Not found", { status: 404 });
	return new Response(object.body, {
		headers: {
			"Content-Type": extension === "svg" ? "image/svg+xml" : "application/pem-certificate-chain",
			"Cache-Control": "public, max-age=3600",
			"Access-Control-Allow-Origin": "*",
			"X-Content-Type-Options": "nosniff",
			"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
		},
	});
}
