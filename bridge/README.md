# MailOS Bridge

Use MailOS mailboxes in **Gmail (Android and iPhone), Outlook, Apple Mail and Thunderbird**. MailOS runs on Cloudflare Workers, which cannot accept mail-app connections, so this small server translates the standard protocols to the MailOS JMAP API:

| Protocol | Port | What it does |
|---|---|---|
| IMAP over TLS | 993 | Two-way sync of folders, read/flagged status, moves and deletes (recommended) |
| IMAP + STARTTLS | 143 | Same, upgraded to TLS |
| POP3 over TLS | 995 | Downloads Inbox mail into the app |
| POP3 + STLS | 110 | Same, upgraded to TLS |
| SMTP over TLS | 465 | Sends mail through MailOS (saved in Sent) |
| SMTP submission + STARTTLS | 587 | Same |

Sign-in for every app: **username** = the full mailbox address, **password** = a MailOS **app password** (MailOS → Settings → App passwords). The account's normal password is never used by mail apps.

## How IMAP maps to MailOS

- **Folders:** Inbox, Drafts, Sent, Archive, Spam and Trash (marked with IMAP SPECIAL-USE so apps file things in the right place), plus your own MailOS folders. Creating, renaming and deleting folders in the app changes them in MailOS.
- **Read and flagged** sync both ways. *Answered*, *Forwarded* and other app-only flags are kept by the bridge.
- **Moving** a message moves it in MailOS. MailOS keeps one copy of each message, so an app's *copy to folder* also moves it (apps that move by "copy, then delete the original" get exactly the move they meant).
- **Deleting** moves to MailOS Trash; deleting from Trash or Drafts deletes for good.
- **New mail** arrives through IMAP IDLE: the bridge checks MailOS every `IMAP_IDLE_POLL_SECONDS` (20 by default).
- **Drafts** saved by the app go to MailOS Drafts. **Sent copies** that apps save after sending are matched to the message MailOS already filed in Sent when it was sent through this bridge's SMTP server, so nothing is duplicated. MailOS does not accept other new messages over IMAP (for example dragging mail from another account into the Inbox).
- **UIDs** are kept in a small SQLite file (`BRIDGE_DB`, default `data/bridge.sqlite`; a Docker volume in `docker-compose.yml`). Keep it: if it is lost, apps see new UIDVALIDITY values and download every folder again.

## Deploy on a VPS

**Free option:** step-by-step for Oracle Cloud's Always Free tier in [ORACLE-FREE-TIER.md](ORACLE-FREE-TIER.md).

Any small Linux VPS works (1 vCPU / 1 GB). Ports 143, 993, 110, 995, 465 and 587 must be open; port 80 is needed briefly for the certificate.

1. **DNS:** add an `A` record, e.g. `connect.example.com` → the VPS IP, **DNS only** (grey cloud in Cloudflare — the proxy cannot carry mail protocols).
2. **Install Docker** on the VPS, copy this `bridge/` folder there, then:
   ```bash
   cp .env.example .env          # set MAILOS_URL and BRIDGE_HOSTNAME
   docker compose run --rm -p 80:80 certbot certonly --standalone -d connect.example.com --agree-tos -m you@example.com
   sudo chown -R 1000:1000 letsencrypt   # the bridge runs as uid 1000 and must read the key
   docker compose up -d --build bridge
   ```
3. **Renew the certificate** weekly (cron): `docker compose run --rm -p 80:80 certbot renew && sudo chown -R 1000:1000 letsencrypt && docker compose restart bridge`

Check it: `openssl s_client -connect connect.example.com:993 -quiet` should print `* OK [CAPABILITY IMAP4rev1 ...] MailOS IMAP ready`.

**Upgrading a bridge that only had POP3 and SMTP:** pull, open ports **143 and 993** in the firewall, then `docker compose up -d --build bridge`.

## App settings

**IMAP (recommended, two-way sync):**

| Setting | Value |
|---|---|
| Account type | **IMAP** |
| Incoming (IMAP) | `connect.example.com`, port **993**, SSL/TLS (or 143 STARTTLS) |
| Outgoing (SMTP) | `connect.example.com`, port **465** SSL/TLS (or 587 STARTTLS) |
| Username | full email address |
| Password | MailOS app password |

**POP3 (download only):** incoming `connect.example.com`, port **995**, SSL/TLS; outgoing, username and password as above.

| App | How to add the account |
|---|---|
| Gmail app on **iPhone** | Settings → Add account → **Other (IMAP)** → settings above |
| Gmail app on **Android** | Settings → Add account → **Other** → **Personal (IMAP)** → settings above |
| **Outlook** mobile app (iPhone, Android) | Add account → enter the address → choose **IMAP** (advanced settings) → settings above |
| **Apple Mail** (iPhone, iPad, Mac) | Add account → Other → Add Mail Account → **IMAP** → settings above |
| **Thunderbird**, Outlook for Windows | Add account → manual/advanced setup → IMAP → settings above |
| **Gmail on the web** | *Send mail as* works with the SMTP settings. Google ended *Check mail from other accounts* (POP fetching) in 2026, so it can no longer download mail. |

## Development

```bash
npm install
npm test                                    # fake MailOS server, no network
MAILOS_URL=https://mail.example.com ALLOW_PLAINTEXT=true IMAP_PORT=1143 POP3_PORT=1110 SUBMISSION_PORT=2587 npm start
```

Environment: `IMAP_MAX_MESSAGES` (newest messages shown per folder, default 10000), `IMAP_IDLE_POLL_SECONDS` (default 20), `POP3_MAX_MESSAGES` (default 1000), `BRIDGE_DB` (SQLite path), and the `*_PORT` variables shown in `docker-compose.yml`. Node 22.13 or newer (the bridge uses the built-in `node:sqlite`).

Security notes: only authenticated users can send, and only as addresses their MailOS account owns (no open relay). Without `TLS_CERT`/`TLS_KEY` the bridge refuses to start unless `ALLOW_PLAINTEXT=true` (local testing only); with TLS configured, plaintext ports require STARTTLS/STLS before login (IMAP advertises LOGINDISABLED until then).

MailOS Bridge is part of MailOS by 14 Technologies, licensed AGPL-3.0.
