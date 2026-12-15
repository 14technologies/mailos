import { getEnv } from "@/lib/cloudflare";
import { unsubscribeByToken } from "@/lib/campaigns/service";

type Params = { params: Promise<{ token: string }> };

function escapeHtml(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function page(title: string, body: string, status = 200): Response {
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title>
<style>body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#f6f7f7;color:#1f2933;display:grid;place-items:center;min-height:100vh}main{background:#fff;max-width:420px;margin:24px;padding:32px;border-radius:16px;box-shadow:0 1px 3px rgba(0,0,0,.08)}h1{font-size:20px;margin:0 0 12px}p{line-height:1.5;color:#4b5563}button{background:#0f766e;color:#fff;border:0;border-radius:999px;padding:12px 22px;font-size:15px;cursor:pointer}button:hover{background:#115e59}</style></head>
<body><main><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`;
	return new Response(html, {
		status,
		headers: {
			"content-type": "text/html; charset=utf-8",
			"cache-control": "no-store",
			"x-robots-tag": "noindex",
			"content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
			// Not "no-referrer": that makes the confirm form post with `Origin: null`, which the
			// framework's CSRF check rejects. "same-origin" still keeps the token from other sites.
			"referrer-policy": "same-origin",
		},
	});
}

/** Shows a confirm button only: link scanners open links, so a GET never unsubscribes by itself. */
export async function GET(_request: Request, { params }: Params) {
	const { token } = await params;
	if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return page("Link not valid", "<p>This unsubscribe link is not valid.</p>", 404);
	return page(
		"Unsubscribe",
		`<p>Stop receiving these emails? You won't get further messages from this sender's mailings.</p><form method="post"><button type="submit">Unsubscribe</button></form>`,
	);
}

/** The confirm button, and one-click unsubscribe from the mail app (RFC 8058, body "List-Unsubscribe=One-Click"). */
export async function POST(_request: Request, { params }: Params) {
	const { token } = await params;
	const result = await unsubscribeByToken(getEnv(), token).catch((error) => {
		console.error("Unsubscribe failed", error);
		return undefined;
	});
	if (result === undefined) return page("Something went wrong", "<p>We couldn't record this. Please try again in a moment.</p>", 500);
	if (!result) return page("Link not valid", "<p>This unsubscribe link is not valid.</p>", 404);
	return page("You're unsubscribed", `<p>${escapeHtml(result.email)} won't receive further mailings from ${escapeHtml(result.from.replace(/^.*<([^>]+)>.*$/, "$1"))}.</p>`);
}
