# MailOS AI connector gateway

One address (`https://mcp.14technologies.com/mcp`) for connecting Claude, ChatGPT and other AI apps to a customer's own MailOS server. A small Cloudflare Worker; no database, just one KV namespace.

## How a connection works

1. The AI app registers (`POST /register`, stateless) and sends the person to `/authorize`.
2. The person types their MailOS address or work email. The gateway looks for a MailOS at that host (`/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, which must name that same https origin), checks its license, registers with it, and redirects the person there to sign in and choose permissions.
3. MailOS returns to `/callback`. The gateway exchanges the code (PKCE) for the person's MailOS access key, stores it encrypted with `GATEWAY_ENC_KEY`, and gives the AI app its own `gw_` token (`/token`, PKCE).
4. `/mcp` forwards the app's requests to `https://<their host>/mcp` with their MailOS key. If MailOS answers 401 (the person revoked access) the gateway forgets the token so the app signs in again.

Nothing about mail or calendar content is stored or logged. KV holds: short-lived sign-in state (15 min), one-time codes (5 min), encrypted keys keyed by a hash of the `gw_` token (180 days), and per-minute rate-limit counters.

## License check (off for mcp.14technologies.com)

mcp.14technologies.com runs with `REQUIRE_LICENSE=false`: any MailOS server can connect, licensed or not. With `REQUIRE_LICENSE=true` a MailOS must show a valid, unexpired, signed MailOS Pro or Team license reply for its own host at `GET /api/license/proof`. The reply is verified with the 14technologies.com license server's public key (`LICENSE_PUBLIC_KEY` overrides the built-in one). Licenses are re-checked every 24 hours. 

## Deploy (Cloudflare account that owns the 14technologies.com zone)

```powershell
cd gateway
npx wrangler kv namespace create GATEWAY_KV      # copy the id into wrangler.jsonc
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))" | npx wrangler secret put GATEWAY_ENC_KEY
npx wrangler deploy                              # also creates the mcp.14technologies.com custom domain
```

Check `npx wrangler whoami` shows the 14 Technologies account first. Tests: `node --test --test-concurrency=1 tests/mcp-gateway.test.mjs` from the repository root.
