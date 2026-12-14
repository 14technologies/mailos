# MailOS handbook

A step-by-step guide for businesses running MailOS on their own Cloudflare account. By the end, your team signs in at **`https://mail.yourcompany.com`**, sends and receives mail at **`name@yourcompany.com`**, and has the app on their phones.

Time needed: about 30 minutes. You need a Cloudflare account that manages your domain's DNS.

---

## 1. Before you start

- [ ] Your domain (for example `yourcompany.com`) uses **Cloudflare DNS**, on the Cloudflare account you will deploy to.
- [ ] A **Workers Paid** plan if you want to send mail through Cloudflare (receiving works on the free plan).
- [ ] If you bought **MailOS Pro or Team**: your order number and the **licence key** from your 14 Technologies order email. Nothing else is needed for licensing.

## 2. Create the Cloudflare API token (`CF_TOKEN`)

MailOS uses this token to set up mail routing, sending and your `mail.` web address for you.

1. Cloudflare dashboard → **Manage Account → Account API Tokens → Create Token → Custom token**.
2. **Policy 1 – your domains** (choose *Specific zones* and pick every domain you will use):
   - Zone → **Zone: Read**
   - Zone → **DNS: Edit**
   - Zone → **Zone Settings: Edit**
   - Zone → **Email Routing Rules: Edit**
   - Zone → **Workers Routes: Edit** ← lets MailOS put the app on `mail.yourcompany.com`
3. **Policy 2 – entire account**:
   - Account → **Email Sending: Edit** (to send mail)
   - Account → **Workers Scripts: Edit** (needed with Workers Routes for the `mail.` address)
4. Create the token and copy the **secret** (not the token ID, no `Bearer`).

## 3. Deploy MailOS

1. Open the **Deploy to Cloudflare** button in the [README](../README.md) and sign in.
2. Pick the Cloudflare account that owns your domain.
3. Keep the app name **`mailos`**.
4. When asked for variables and secrets, paste your token into **`CF_TOKEN`**.
5. Deploy and wait until it says it is live. Open the `…workers.dev` address it shows.

## 4. First-run setup (in the browser)

MailOS guides you through three screens:

1. **System** – checks Cloudflare and prepares the database. Press **Check again** until it is green.
2. **Domain** – type `yourcompany.com`. MailOS turns on Email Routing, adds the sending records and, if you allow it, replaces old MX records from your previous email provider.
3. **Account** – choose your first address (for example `you@yourcompany.com`) and a password, or a passkey.

Send yourself a test email from another address and reply to it.

## 5. Activate your Pro or Team licence

Skip this step on the free plan.

Your licence key arrives by email as soon as your payment is confirmed (card payments at once; bank transfers once we confirm the transfer). It is also under **My Account** on 14technologies.com.

1. Open your final address, `https://mail.yourcompany.com`. The licence is registered to the address you activate from.
2. Go to **Admin → Update database** if MailOS offers an update, then **Admin → Licenses**.
3. Choose your plan, paste your licence key and press **Activate**. Pro and Team features unlock at once.

MailOS 0.5.6 and later need no extra settings. On an older version that says *"License checks are not configured"*, update first (**Admin → General → Update**).

## 6. Sign in at `mail.yourcompany.com`

**This happens automatically.** When you connect a domain (step 4 or **Admin → Domains → New domain**), MailOS attaches `mail.yourcompany.com` to itself on Cloudflare, including the DNS record and certificate. Allow a minute or two for the certificate.

- Check it under **Admin → Domains → your domain → Sign-in address**. It shows **Ready** with **Open** and **Copy link** buttons, or a **Set up** button and the reason if it could not be done.
- If you open the old `…workers.dev` address, the sign-in page shows a **Sign in at your company address** link.
- Recommended: **Workers & Pages → mailos → Settings → Variables and Secrets → Add** → Text **`APP_URL`** = `https://mail.yourcompany.com` → **Deploy**, so links in emails, invites and Resend/SES webhooks use it.

If it says **Not set up**:

| Reason shown | Fix |
|---|---|
| Needs Workers Routes permission | Edit the `CF_TOKEN` token and add **Zone → Workers Routes: Edit** and **Account → Workers Scripts: Edit** (step 2), then press **Set up**. |
| Already has a DNS record | Delete the old `mail` record (often a CNAME from a previous provider) in Cloudflare DNS, then press **Set up**. |
| Attached to another Worker | `mail.` is used by another app. Remove it there, or add a different name by hand: **Workers & Pages → mailos → Settings → Domains & Routes → Add → Custom domain**. |

## 7. Add your team

1. **Admin → Mailboxes → New mailbox** for each person (`anna@`, `sales@`, `support@`…).
2. Shared inboxes: create one mailbox and give several people access to it.
3. Each person signs in at `https://mail.yourcompany.com` with the address and password you set, then adds a passkey under **Settings → Security** so they never need the password again.

## 8. Your signature

**Settings → Account → Email signature.** Each inbox has its own.
- **Plain text**: type your name, role and phone.
- **HTML**: switch to *HTML* and paste the signature your designer made. The preview shows exactly what recipients see. Scripts and forms are removed automatically; use `https://` image links or small embedded images.

MailOS never adds its own footer or logo to mail you send.

### Your logo in recipients' inboxes (BIMI)

**Admin → Domains → your domain → Sender logo.** Inboxes that support BIMI show this logo next to your mail, in place of the grey initial.
1. **Upload your logo as an SVG.** MailOS converts it to the strict format inboxes require: SVG Tiny PS, square, with no scripts or outside links, under 32 KB. If a file can't be converted, the page says what to change, such as removing an embedded photo or a filter.
2. **Email policy (DMARC).** Logos only show for domains that quarantine or reject mail failing SPF and DKIM. Before you tap **Turn on enforcement**, make sure every service that sends as your domain (newsletters, invoicing, your website's contact form) is set up with SPF or DKIM, or that mail will go to spam.
3. **BIMI record.** When Cloudflare manages your DNS, MailOS publishes `default._bimi.yourcompany.com` for you. Otherwise, copy the record shown and add it at your DNS provider.
4. **Mark certificate (optional).** Yahoo Mail shows the logo with steps 1–3. Gmail and Apple Mail also need a Verified Mark Certificate (VMC, needs a registered trademark) or a Common Mark Certificate (CMC, needs the logo in public use for 12 months). Both are bought from a certificate authority such as DigiCert or Sectigo. Upload the `.pem` file they send, and MailOS adds it to the record.

The logo and certificate are served from `https://mail.yourcompany.com/bimi/yourcompany.com.svg` and `.pem`, so MailOS must be reached over HTTPS. Inboxes cache logos, so a change can take a day or more to show.

## 9. Phones

- **Android**: install the MailOS app (APK from the releases page), enter `https://mail.yourcompany.com` once, then sign in.
- **iPhone / any phone**: open `https://mail.yourcompany.com` in the browser → Share → **Add to Home Screen**. It works like an app and can show notifications.

On the phone: swipe a message right to mark read/unread, left to archive, pull down to refresh, and tap **Compose** at the bottom right.

## 10. Moving from Gmail, Outlook or another provider

- **Import old mail**: **Settings → Import** (Gmail Takeout `.mbox`, IMAP, or a zip export).
- **Switching MX**: step 4 can replace the old provider's MX records. Mail starts arriving in MailOS within minutes; keep the old account open for a week in case a sender's server cached the old records.

## 11. Updating

**Admin → General → Update** when a new version is available, then **Admin → Update database** if prompted. Your data and dashboard variables are kept.

## Let an AI agent do it (optional)

If you use an AI coding agent with terminal access (for example Claude Code), it can do steps 2–5 for you. Replace `yourcompany.com`, paste the prompt, and give it your tokens only when it asks through its secret input. You still finish in the browser: `/setup`, your admin account and licence activation.

```text
Set up MailOS (https://github.com/14technologies/mailos) for my business on my
Cloudflare account. My email domain is: yourcompany.com

Ask me, through a secret input, for: my Cloudflare account ID, a deployment API
token (for Wrangler) and a separate runtime token for the CF_TOKEN secret.
Never print, commit, or put any token in a command argument or tracked file.

1. Read README.md, docs/deployment.md and docs/handbook.md first. Follow them.
2. Deploy: keep the Worker name exactly "mailos"; create or reuse the D1
   database, R2 bucket and queues listed in docs/deployment.md; install
   dependencies and run npm run deploy. Store CF_TOKEN as a Worker secret.
   Do not run remote D1 migrations by hand; MailOS /setup does that.
3. Check that CF_TOKEN has: Zone Read, DNS Edit, Zone Settings Edit, Email
   Routing Rules Edit and Workers Routes Edit on yourcompany.com, plus Account
   Email Sending Edit and Workers Scripts Edit. Tell me exactly what is missing.
4. Set the Worker variable APP_URL = https://mail.yourcompany.com (Text, then
   deploy). Licensing needs no variables.
5. If yourcompany.com already has a "mail" DNS record, tell me before changing it.
6. Give me: the workers.dev URL, and a short checklist of what I do in the
   browser: open /setup, connect yourcompany.com, create my admin account,
   confirm Admin -> Domains -> Sign-in address shows Ready, then activate my
   licence under Admin -> Licenses from https://mail.yourcompany.com.

Do not delete DNS records, email routes or Workers you did not create without
asking me first.
```

## Troubleshooting

| Problem | Fix |
|---|---|
| "License checks are not configured" | You are on a version before 0.5.6: **Admin → General → Update**, then activate again. |
| `mail.` address shows "Not set up" | See the table in step 6. |
| Mail is not arriving | **Admin → Domains** → open the domain → check the routing status and DNS checks. |
| Can't send | You need a Workers Paid plan and Email Sending onboarded for the domain (**Compute → Email Service → Email Sending**). |
| Forgot password | Use **Forgot password?** on the sign-in page, or ask an admin to reset it under **Admin → Accounts**. |

More detail: [deployment.md](deployment.md), [providers.md](providers.md), [troubleshooting.md](troubleshooting.md).
