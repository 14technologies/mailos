import { escapeHtml } from "./util.ts";

const STYLE = `*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0c0c0c;color:#f2f2f2;font:16px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;padding:20px}
main{width:100%;max-width:440px;background:#161616;border:1px solid #2a2a2a;border-radius:16px;padding:28px}
img{width:44px;height:44px;border-radius:10px}h1{font-size:22px;margin:14px 0 6px}p{color:#bdbdbd;margin:6px 0 16px}
label{display:block;font-weight:600;margin:14px 0 6px}input[type=text]{width:100%;padding:12px;border-radius:10px;border:1px solid #3a3a3a;background:#0c0c0c;color:#fff;font-size:16px}
button{margin-top:16px;width:100%;padding:12px;border:0;border-radius:10px;background:#fff;color:#000;font-weight:700;font-size:16px;cursor:pointer}
.err{background:#3a1515;border:1px solid #7a2a2a;color:#ffd7d7;padding:10px 12px;border-radius:10px;margin:12px 0}small{display:block;color:#8d8d8d;margin-top:14px}a{color:#fff}`;

export const PAGE_HEADERS = {
	"Content-Type": "text/html; charset=utf-8",
	"Cache-Control": "no-store",
	"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src https://mail.14technologies.com; form-action 'self' https:; base-uri 'none'; frame-ancestors 'none'",
	"X-Content-Type-Options": "nosniff",
	"Referrer-Policy": "no-referrer",
};

function shell(title: string, body: string): string {
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><link rel="icon" href="/icon-512.png" type="image/png"><style>${STYLE}</style></head><body><main><img src="https://mail.14technologies.com/icon-96.png" alt="MailOS" width="44" height="44">${body}</main></body></html>`;
}

export function connectPage(input: { pending: string; clientName: string; returnTo: string; error?: string; value?: string }): string {
	return shell("Connect MailOS", `<h1>Connect MailOS</h1>
<p>${escapeHtml(input.clientName)} wants to read and work with your email and calendar in MailOS. Next you will sign in to your own MailOS and choose exactly what to allow. You will then return to <strong>${escapeHtml(input.returnTo)}</strong>.</p>
${input.error ? `<div class="err" role="alert">${escapeHtml(input.error)}</div>` : ""}
<form method="post" action="/connect"><input type="hidden" name="p" value="${escapeHtml(input.pending)}">
<label for="address">Your MailOS address or work email</label>
<input id="address" name="address" type="text" inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false" placeholder="mail.yourcompany.com or you@yourcompany.com" value="${escapeHtml(input.value ?? "")}" required>
<button type="submit">Continue to MailOS</button></form>
<small>14 Technologies passes requests between ${escapeHtml(input.clientName)} and your MailOS. It keeps no copy of your email. <a href="https://mail.14technologies.com/privacy" rel="noopener">Privacy</a></small>`);
}

export function messagePage(title: string, message: string): string {
	return shell(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`);
}

export function homePage(issuer: string): string {
	return shell("MailOS AI connector", `<h1>MailOS AI connector</h1>
<p>This is the connection address for using MailOS from Claude, ChatGPT and other AI apps. Add <strong>${escapeHtml(issuer)}/mcp</strong> as a connector, then enter your own MailOS address when asked.</p>
<p>It works with any MailOS server, with or without a license. Made by <a href="https://14technologies.com">14 Technologies</a>. <a href="https://github.com/14technologies/mailos/blob/main/docs/email-assistant-and-mcp.md">How it works</a></p>`);
}
