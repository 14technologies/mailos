# MailOS handbook

A step-by-step guide for businesses running MailOS on their own Cloudflare account. By the end, your team signs in at **`https://mail.yourcompany.com`**, sends and receives mail at **`name@yourcompany.com`**, and has the app on their phones.

Time needed: about 30 minutes. You need a Cloudflare account that manages your domain's DNS.

---

## 1. Before you start

- [ ] Your domain (for example `yourcompany.com`) uses **Cloudflare DNS**, on the Cloudflare account you will deploy to.
- [ ] A **Workers Paid** plan if you want to send mail through Cloudflare (receiving works on the free plan).
- [ ] If you bought **MailOS Pro or Team**: your order number and licence key from your 14 Technologies order email, and the **licence public key** we sent you (see step 5).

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

1. Cloudflare dashboard → **Workers & Pages → mailos → Settings → Variables and Secrets → Add**.
   - Type: **Text**
   - Name: **`FOURTEEN_LICENSE_PUBLIC_KEY`**
   - Value: the licence public key from your 14 Technologies order email (one line, ends with `=`).
   - Press **Deploy**. (MailOS keeps dashboard variables across updates.)
2. In MailOS go to **Admin → Update database** if it offers an update, then **Admin → Licenses**.
3. Paste your licence key, press **Activate**. Team and Pro features (branding, more mailboxes) unlock at once.

If you see *"License checks are not configured"*, step 1 is missing or was not deployed. If you see *"not a valid Ed25519 public key"*, the value was cut short when pasting.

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

## 9. Phones

- **Android**: install the MailOS app (APK from the releases page), enter `https://mail.yourcompany.com` once, then sign in.
- **iPhone / any phone**: open `https://mail.yourcompany.com` in the browser → Share → **Add to Home Screen**. It works like an app and can show notifications.

On the phone: swipe a message right to mark read/unread, left to archive, pull down to refresh, and tap **Compose** at the bottom right.

## 10. Moving from Gmail, Outlook or another provider

- **Import old mail**: **Settings → Import** (Gmail Takeout `.mbox`, IMAP, or a zip export).
- **Switching MX**: step 4 can replace the old provider's MX records. Mail starts arriving in MailOS within minutes; keep the old account open for a week in case a sender's server cached the old records.

## 11. Updating

**Admin → General → Update** when a new version is available, then **Admin → Update database** if prompted. Your data and dashboard variables are kept.

## Troubleshooting

| Problem | Fix |
|---|---|
| "License checks are not configured" | Add `FOURTEEN_LICENSE_PUBLIC_KEY` (step 5) and press Deploy. |
| `mail.` address shows "Not set up" | See the table in step 6. |
| Mail is not arriving | **Admin → Domains** → open the domain → check the routing status and DNS checks. |
| Can't send | You need a Workers Paid plan and Email Sending onboarded for the domain (**Compute → Email Service → Email Sending**). |
| Forgot password | Use **Forgot password?** on the sign-in page, or ask an admin to reset it under **Admin → Accounts**. |

More detail: [deployment.md](deployment.md), [providers.md](providers.md), [troubleshooting.md](troubleshooting.md).
