# MailOS admin handbook

For the person who sets up and runs MailOS for a company. By the end, your team signs in at **`https://mail.yourcompany.com`**, sends and receives mail at **`name@yourcompany.com`**, and has the app on their phones. Everyday use is in the [user guide](user-guide.md); give that one to your team.

Time needed: about 20 to 30 minutes. New DNS settings can take up to an hour to work everywhere.

## What MailOS is

MailOS is business email for your own domain that runs on your own Cloudflare account. It has mail, calendar, booking pages, contacts, campaigns and Drive in one place, on the web and in apps for Windows, Mac, Linux, Android and iPhone. The code is open source (AGPL).

| | Free | Pro | Team |
|---|---|---|---|
| Logins (people who sign in) | 1 | 10 | Unlimited |
| Mailboxes (addresses) | 10 | 50 | Unlimited |
| Domains | 1 | 3 | Unlimited |
| Drive for each person | 1 GB | 25 GB | 100 GB |
| Mail, calendar, booking, contacts, campaigns, rules, apps, Claude and ChatGPT connection | Yes | Yes | Yes |
| AI summary, replies and writing | | Yes | Yes |
| Your app name, logo and email layout | | Yes | Yes |
| Forward all of a person's mail with one setting | | Yes | Yes |
| Shared inboxes, booking events with several hosts | | | Yes |

Prices and current offers are on the [MailOS page](https://14technologies.com/products/mailos/). Cloudflare bills you directly for storage above its free allowance.

## 1. Before you start

- [ ] **Your domain** (for example `yourcompany.com`) uses Cloudflare DNS. No domain yet? Buy one in Cloudflare. Bought it elsewhere? Add it to Cloudflare, then paste the two nameserver addresses Cloudflare shows into the place you bought it. Your website and existing email keep working.
- [ ] **A free Cloudflare account** with R2 storage turned on once: **Storage & databases → R2 → Overview**. It has a free allowance; Cloudflare may ask for a card.
- [ ] **A free GitHub account.** Cloudflare keeps your own copy of MailOS there.
- [ ] **A free [Resend](https://resend.com) account** for sending: 100 emails a day.
- [ ] If you bought **Pro or Team**: the license key from your order email.

## 2. Deploy MailOS

1. Press **Deploy to Cloudflare** in the [README](../README.md) and sign in.
2. Pick the Cloudflare account that owns your domain, and connect GitHub.
3. Leave every setting as it is, also the name **`mailos`**.
4. Deploy and wait until it says it is live. Open the `…workers.dev` address it shows.

## 3. Connect Cloudflare and create your account

MailOS opens its setup by itself.

1. **System.** In **Connect your Cloudflare account**, press **Open Cloudflare with MailOS’s permissions filled in**. If Email Routing Rules or Email Routing Addresses are not ticked, add them with **Edit**. Choose **Continue to summary → Create Token**, copy the token, paste it into MailOS and press **Connect**. When the checks are green, press **Continue**.
2. **Domain.** Type your domain and leave the field; MailOS finds it in Cloudflare. Leave **Send through Cloudflare** off if you use Resend. Press **Continue**.
3. **Account.** Choose your first address, a password and a recovery email. If your domain still has another provider's MX records, tick **Replace existing MX records**; from then on new mail comes to MailOS. **Create account** stays off until you tick it. Press it and sign in.

Not ready to move your mail yet? Turn on **Skip DNS setup** on the Domain step. MailOS then changes no DNS. Set up receiving and the sign-in address later under **Admin → Domains**.

Add a passkey later, when you sign in at `mail.yourcompany.com` (step 5). A passkey works only on the address where it was made.

You can now **receive** mail. Sending is the next step.

## 4. Turn on sending with Resend

1. Open **Admin → Domains → Show details → Setup sending email** and switch on **Resend**. The notice **Turn on sending** at the top of MailOS leads there too.
2. Create a **Full access** key at [resend.com/api-keys](https://resend.com/api-keys), paste it and press **Save key**.
3. Press **Setup domain and DNS**. MailOS adds the domain to Resend and writes the DNS records.
4. Press **Check status** until it says **Domain verified in Resend**. This can take a few minutes. Then press **Send test email**.

Amazon SES and Cloudflare Email Sending (needs Workers Paid) also work; see [providers](providers.md).

## 5. Sign in at `mail.yourcompany.com`

MailOS puts itself on `mail.yourcompany.com` when you connect a domain. Allow a minute or two for the certificate, then check **Admin → Domains → your domain → Sign-in address**. It shows **Ready** with **Open** and **Copy link**, or **Not set up** with the reason and a **Set up** button.

| Reason | Fix |
|---|---|
| Needs Workers Routes permission | Edit the MailOS token in Cloudflare and add **Zone → Workers Routes: Edit** and **Account → Workers Scripts: Edit**, then press **Set up**. |
| Already has a DNS record | Delete the old `mail` record in Cloudflare DNS (often left by a previous provider), then press **Set up**. |
| Attached to another Worker | `mail.` is used by another app. Remove it there, or add another name in Cloudflare: **Workers & Pages → mailos → Settings → Domains & Routes → Add → Custom domain**. |

Recommended: set the Worker variable **`APP_URL`** to `https://mail.yourcompany.com` (**Workers & Pages → mailos → Settings → Variables and Secrets**), so links in emails and invitations use it. Passkeys made on another address, such as `…workers.dev`, stop working then, so keep a password until you have added a new one.

## 6. Activate Pro or Team

Skip this on the free plan. The key arrives by email once your payment is confirmed. It is also under **My Account** on 14technologies.com.

![The Licenses page](screenshots/guide/licenses.png)

1. Open MailOS at the address you will keep, `https://mail.yourcompany.com`. A key works on one address.
2. Go to **Admin → Licenses**, paste the key and press **Activate**. MailOS sees by itself whether it is Pro or Team.

MailOS checks the key every day, so a renewal needs no action; **Check license** does it at once. When a yearly plan ends, its paid features keep working for 7 more days and then pause. Mail, mailboxes and logins stay. To move to another address, press **Deactivate** first; that frees the key.

## 7. Add your team

**A person with their own login** (Pro and Team): **Admin → Accounts → New account**. Choose the address, a first password of at least 8 characters and the role. This also makes their mailbox. Give them the [user guide](user-guide.md), and ask them to save a **Recovery email** under **Settings → Account**; without it **Forgot password?** cannot send them a link.

![The Accounts page](screenshots/guide/accounts.png)

**An extra address for yourself** such as `info@`: **Admin → Mailboxes → New mailbox → Personal inbox**. This does not make a login.

**A shared inbox** (Team): **New mailbox → Shared inbox**, then open it and add people under **Shared access**:

![Access to a shared inbox](screenshots/guide/shared.png)

- **Can read**: open and read mail.
- **Can read and send**: also write and answer.
- **Full access**: also move and delete mail and change settings.

**Someone leaves:** **Admin → Accounts**, open the person and turn off **Account enabled** and press **Save details**. They are signed out and their login becomes free for someone else. This works on every plan.

**Forwarding:** the setting **Forwarding email** in a person's account sends a copy of all their mail (Pro and Team). A rule that forwards only some mail is free. In both cases the address must first be confirmed in Cloudflare under **Email Routing → Destination addresses**.

## 8. Your brand

**Admin → Branding** (Pro and Team) sets the app name, the app icon and the email layout. People choose **Company layout** when they write in HTML mode; normal emails are never wrapped. MailOS never adds its own footer or logo to mail you send.

### Your logo in recipients' inboxes (BIMI)

**Admin → Domains → your domain → Sender logo.** Inboxes that support BIMI show this logo next to your mail, in place of the gray initial.
1. **Upload your logo as an SVG.** MailOS converts it to the strict format inboxes require: SVG Tiny PS, square, with no scripts or outside links, under 32 KB. If a file can't be converted, the page says what to change, such as removing an embedded photo or a filter.
2. **Email policy (DMARC).** Logos only show for domains that quarantine or reject mail failing SPF and DKIM. Before you tap **Turn on enforcement**, make sure every service that sends as your domain (newsletters, invoicing, your website's contact form) is set up with SPF or DKIM, or that mail will go to spam.
3. **BIMI record.** When Cloudflare manages your DNS, MailOS publishes `default._bimi.yourcompany.com` for you. Otherwise, copy the record shown and add it at your DNS provider.
4. **Mark certificate (optional).** Yahoo Mail shows the logo with steps 1–3. Gmail and Apple Mail also need a Verified Mark Certificate (VMC, needs a registered trademark) or a Common Mark Certificate (CMC, needs the logo in public use for 12 months). Both are bought from a certificate authority such as DigiCert or Sectigo. Upload the `.pem` file they send, and MailOS adds it to the record.

The logo and certificate are served from `https://mail.yourcompany.com/bimi/yourcompany.com.svg` and `.pem`, so MailOS must be reached over HTTPS. Inboxes cache logos, so a change can take a day or more to show.

## 9. Campaigns (bulk sending)

### Contacts

**Contacts** in the sidebar holds the people you save: name, email, phone, company, notes, and where they came from. Addresses MailOS only saw in your mail stay out of the way; tick **Include addresses from my mail** to see them.

- **Labels** are the small chips next to a name. **MailOS customer** and **Cold lead** are built in; add your own under **Labels and lists**. Click a label above the list to show only those people.
- **Lists** group people you want to email together. Tick contacts, then **Add to list**. Open a list and choose **Email this list** to start a campaign with it. Blocked contacts are left out.
- **Import** reads a CSV or `.xlsx` file with column names in the first row (Name, Email, Phone, Company, Labels, Notes). People you already have are updated, not duplicated. **Export to CSV** and **Export to Excel** save what the current filters show, up to 10,000 contacts.
- **From your website**: a website can save its customers and leads here by itself. In **Admin → API keys**, create a key with only **Save website contacts** ticked (untick **Manage domains**) and give it to the website; see [the API](api.md#website-contacts).

### Sending a campaign

**Campaigns** in the sidebar sends one personal email to every row of a spreadsheet. MailOS sends them from its server on the schedule you choose, so you can close the browser once a campaign is started.

1. **Upload a list**, or pick one of your contact lists under **Or use a contact list** (see [Contacts](#contacts)). A file is a CSV or Excel `.xlsx` file, one contact per row, column names in the first row (up to 10,000 rows). Old `.xls` files can't be read: in Excel, use **Save As → .xlsx or CSV**. Not sure how to lay it out? Download the **Excel template** or **CSV template** under the upload box.
2. **Check the columns.** MailOS finds the email and name columns itself and shows them on one line, for example *Emails from "Email" · names from "First name"*. Press **Change** to pick others, or to choose a subject or message column if some rows should have their own text. Invalid and repeated addresses are counted and skipped.
3. **Write the message.** On Pro and Team, **Write it with AI** does the first draft: say in a line what the campaign is about, pick **Friendly**, **Professional** or **Short**, and press **Write**. It fills in the subject and message using your columns; **Undo** brings your own text back. MailOS sends the AI your column names and one sample row, without email addresses or phone numbers. To write it yourself: plain text; wrap words in `**double asterisks**` to make them bold. Click a column name to insert it as a field, for example `Hello {{First name}},`. Add a fallback for empty cells after a bar: `{{First name|there}}`. The preview shows the exact email for each row; use **Previous / Next** to check a few.
   - **Email style**: **Plain** looks like a personal email, best for one-to-one outreach. **Designed** adds your company logo (the email logo set under **Admin → Branding**), a heading, inbox preview text, a button with your link and color, and a footer with your company name and postal address. Designed emails are built the way email clients expect (tables and inline styles, a layout that fits phones, a button Outlook can draw) and always include a plain-text version. Fields work in the heading, button and footer too, for example a per-row link `{{Link}}`. Most inboxes hide images until the reader allows them, so the logo shows your sender name until then.
4. **Choose when to send.**
   - **Start**: as soon as you start it, or at a set date and time.
   - **Speed**: **Gentle** (50 a day), **Balanced** (150), **Fast** (400), or **Custom** to set your own numbers.
   - **Time zone, sending hours and days** (under **More options**): for example 09:00–17:00, Monday to Friday, in the recipients' time zone. Emails due outside these hours wait for the next opening.
   - **Emails per day**: the most MailOS sends in one day; the rest continue the next sending day.
   - **Wait between emails**: a random wait between the shortest and longest you set (at least 10 seconds), so mail doesn't leave at machine-like intervals.
   - **Pause after failures in a row**: stops the campaign if that many emails fail one after another (default 5), so you can fix the cause.
5. **Review and start.** The review shows when the first email will go out. Use **Save and send me a test** to get the first row's email in your own inbox before anything is sent, **Save as draft** to start later, or **Start sending**.

Rows that will be skipped (an invalid or repeated address) are marked in the preview.

**While it runs**, the campaign page shows sent, scheduled, waiting, failed, skipped and unsubscribed counts, the next send time and every recipient's status. From there you can:
- **Pause / Resume**: pausing also pulls back emails that were scheduled but not yet sent.
- **Edit** (a draft or a paused campaign): change the message, the pace or the sending hours.
- **Cancel campaign**: nothing more is sent. This can't be undone.
- **Send me a test**: sends the first row's email to your own address with `[Test]` in the subject.
- **Download results**: a CSV of every recipient with status, time and any error.

Every campaign email appears in **Sent** like any other mail, and replies arrive in your inbox.

**Unsubscribe.** By default each email gets an unsubscribe link and the one-click unsubscribe header that Gmail and Yahoo require for bulk mail. Someone who unsubscribes is never emailed by any of your later campaigns either. You can turn the link off, but more of your mail may then go to spam, and many countries' laws require it for marketing email.

**Staying out of spam folders**
- Only email people who expect to hear from you or whose work makes your message relevant to them.
- On a new address or domain, start with 20–50 emails a day and increase slowly over a few weeks.
- Keep the gap at 2–5 minutes or more, and send during working hours.
- Make sure your domain's SPF, DKIM and DMARC show green under **Admin → Domains**.
- Leave **Track opens** off unless you need it: the tracking image can lower delivery.

### Why sending stops at 100 a day, and how to raise it

MailOS and Cloudflare Email Routing set no daily limit on receiving. Cloudflare's free plan comfortably covers a small team, about 3,000 incoming emails a day. Sending does have a limit. Out of the box MailOS sends through your domain's own service (Resend's free plan: 100 a day), so campaigns stop there too. Each campaign also has its own **Emails per day** (up to 2,000), but the sending service's limit is reached first.

- **Up to about 1,050 a day, free:** connect the extra services below.
- **More than that:** use a paid sending plan (Resend Pro, Amazon SES, or Cloudflare Email Sending on Workers Paid), and connect it to your domain. If you also use the extra services, raise the **Emails a day** number on line 1 under **Admin → Domains → Extra free sending → Limits and order**; it is preset to 100. Without extra services MailOS adds no limit of its own.
- When every service is full, all emails wait in **Scheduled** and go out just after midnight UTC. MailOS tells the person who sent one.

### More free emails a day (overflow sending)

Free sending plans have a daily cap: Resend's free plan allows 100 emails a day. **Admin → Domains → Extra free sending** lets MailOS move on to other free services once your domain's own service reaches its limit, so your mail keeps going:

| Order | Service | Free plan |
|---|---|---|
| 1 | Your domain's service (for example Resend) | 100 a day |
| 2 | Mailjet | 200 a day, 6,000 a month |
| 3 | Brevo | 300 a day; free emails carry a small "Sent with Brevo" note |
| 4 | SMTP2GO | 1,000 a month, up to about 200 a day |
| 5 | Mailtrap | 150 a day, 4,000 a month, one domain; Mailtrap reviews new accounts before they can send |
| 6 | Mailgun | 100 a day for one domain; Mailgun may ask for a card to activate the account |

All six together give roughly 1,050 free emails on a busy day, and about 850 a day averaged over a month (some plans cap the month, not the day).

Setting it up takes two steps per service:

1. **Create a free account** (the card links to each sign-up page).
2. **Paste the API key and press Connect** (Mailjet shows an API key and a secret key; the others one key or token). The card also links to the page where each service shows its keys.

MailOS does the rest: it checks the key, adds every domain you send from to the service, publishes the DNS records the service asks for in your Cloudflare zone (adding the service to your SPF record without removing anything), asks the service to verify them and switches extra sending on. DNS changes can take a few minutes to an hour to be seen; MailOS checks again every 15 minutes and the card shows **Setting up** until each domain says **Ready to send**. Use **Check now** to check straight away. If a domain's DNS is not on Cloudflare, the card lists the records to add where your DNS is hosted.

Every recipient counts as one email (one message to 3 people uses 3). The card shows how many each service sent today (and this month, for plans with a monthly cap); counts reset at midnight UTC. **Limits and order** lets you change each service's daily and monthly numbers (0 means no limit), switch one off or change the order. A service that reports its quota is used up is skipped for the rest of the day. If every service is full, emails written in MailOS, campaigns and scheduled emails wait and go out just after midnight UTC. Emails sent through the API are refused with a message instead. Replies to mail sent through Mailjet and some other overflow services may not join the original conversation, because they set their own message ID. MailOS never changes your MX records, so incoming mail is not affected by any of these services.

## 10. Apps for phones and computers

All apps are free and open your own MailOS server: enter `mail.yourcompany.com` once, then sign in. Download them from the [MailOS page](https://14technologies.github.io/mailos/#apps) or [GitHub Releases](https://github.com/14technologies/mailos/releases).

| Device | How to install | Notes |
|---|---|---|
| **Windows** 10 and 11 | Run `MailOS-Windows-Setup.exe` (also on ARM PCs; no install: the Portable file). | Windows may say "Windows protected your PC": choose **More info → Run anyway**. |
| **Mac** (macOS 13+, Apple silicon and Intel) | Open `MailOS-macOS.dmg` and drag MailOS to Applications. | The first time, right-click MailOS → **Open**, or System Settings → Privacy & Security → **Open Anyway**. |
| **Linux** | `MailOS-Linux-x86_64.AppImage` (any distribution), the `.deb` (Ubuntu, Debian) or the `.rpm` (Fedora). ARM64 builds are on the release page. | Make the AppImage runnable: `chmod +x MailOS-Linux-x86_64.AppImage`. |
| **Android** 8+ | Open `MailOS-Android.apk` on the phone and allow installing from your browser. | Notifications for new mail, within about 15 minutes when the app is closed. |
| **iPhone / iPad** (iOS 16.4+) | Open your MailOS address in Safari → Share → **Add to Home Screen**. | Own icon, full screen and push notifications. An App Store version needs an Apple Developer account; until then, developers can sideload the unsigned `MailOS-iPhone-unsigned.ipa`. |

**On a computer** the app keeps running near the clock (menu bar on Mac) when you close its window, so new mail still shows up as a notification, and the icon shows your unread count. Right-click the icon for **New email**, **Calendar**, **Drive**, **Start MailOS when I sign in** (Windows installer and Mac), **Change server**, **Check for updates** and **Quit**. Shortcuts: Ctrl+N (⌘N on Mac) new email, Ctrl+1 inbox, Ctrl+2 calendar, Ctrl+3 Drive. Links to other websites open in your normal browser. The app tells you when a new version is out.

**Updates.** New MailOS features need no app update: the apps show your live server. When the app itself has a new version, Windows and Linux download it in the background and install it on the next restart (or right away from the tray menu: **Restart to update**); Android shows **Update** and installs it in about a minute (the first time, Android asks you to allow MailOS to install updates); Mac and iPhone show a notice with the download. If a version is too old to keep working, the app shows **Update MailOS to continue** before opening the mailbox. You stay signed in through every update. Android 1.0.13 and older have no update button: install the latest version once from the MailOS page.

**Notifications on Android.** Each new email shows the sender, subject and a preview. Without opening the app you can **Reply** (type it in the notification and send), **Mark as read** or **Delete** (moves it to Trash). Tap the notification to open the email.

**Warnings when installing.** Windows and macOS warn about apps that are not signed with a paid publisher certificate yet; it is a notice about the publisher, not about a virus. GitHub builds the Windows, Mac, Linux and iPhone files from the public source code; check one with `gh attestation verify <file> -R 14technologies/mailos`. The Android app is signed by 14 Technologies. `SHA256SUMS.txt` lists the fingerprint of every file.

**On a phone**: swipe a message right to mark read/unread, left to archive, pull down to refresh, and tap **Compose** at the bottom right. In the Android app, press Back at the inbox to reload or change the server.

## Use MailOS from Claude, ChatGPT or another AI app

In **Settings → API keys**, copy the address under **Use MailOS from Claude, ChatGPT or another AI app**. In Claude (Free plan too) go to Settings → Connectors → Add custom connector; in ChatGPT (plans with developer mode) go to Settings → Apps → Advanced settings → Developer mode → Create app. Paste the address, then sign in on the MailOS screen that opens and choose what the AI may do and in which mailboxes. Every permission is ticked to start with, including **Send and schedule without asking** and **Bulk campaigns**. Untick what the AI should not do. To disconnect, select **Revoke** next to the app in Settings → API keys. More in [Email assistant and MCP](email-assistant-and-mcp.md).

## 11. Moving from Gmail, Outlook or another provider

- **Import old mail**: **Settings → Import** (Gmail Takeout `.mbox`, IMAP, or a zip export).
- **Switching MX**: step 3 can replace the old provider's MX records. Mail starts arriving in MailOS within minutes; keep the old account open for a week in case a sender's server cached the old records.

## Gmail, Outlook, Apple Mail and Thunderbird

These apps reach MailOS through the optional **MailOS bridge**, a small extra server on Linux (a free one is enough): see [bridge/README.md](../bridge/README.md). People then make a password under **Settings → App passwords**; the same page shows the ports. Tell them the server name, which is the address of your bridge. Gmail in a web browser can only send this way.

## 12. Run and update MailOS

![The Admin overview](screenshots/guide/admin.png)

- **Updates:** **Admin → Overview → Application update**. **Update MailOS** needs a one-time setup, see [auto update](deployment.md#auto-update). After every update press **Update database** if MailOS shows it. Your data and settings stay.
- **Backups:** **Admin → Backups**. Turn on **Enable Automatic backup** in its settings; it runs at 02:00 UTC. A restore replaces all current records.
- **Activity:** **Admin → Activity** shows sign-ins, account security, sent email, and email that was opened, moved or deleted.
- **Webhooks and API keys:** for your developer, see the [API](api.md).

## Let an AI agent do it (optional)

If you use an AI coding agent with terminal access (for example Claude Code), it can do the deployment for you. Replace `yourcompany.com`, paste the prompt, and give it your tokens only when it asks through its secret input. You still finish in the browser: `/setup`, your admin account, sending and your license.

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
   confirm Admin -> Domains -> Sign-in address shows Ready, turn on sending with
   Resend, then activate my license under Admin -> Licenses from
   https://mail.yourcompany.com.

Do not delete DNS records, email routes or Workers you did not create without
asking me first.
```

## Troubleshooting

| Problem | Fix |
|---|---|
| The license cannot be activated | Press **Update database** on **Admin → Overview** if it is there, then try again from the address you will keep. |
| `mail.` address shows "Not set up" | See the table in step 5. |
| Mail is not arriving | **Admin → Domains** → open the domain → check the routing status and DNS checks. |
| Can't send | Turn on sending for the domain, see step 4. Resend is free; Cloudflare Email Sending needs Workers Paid. |
| Forgot password | **Forgot password?** on the sign-in page works if a recovery email was saved. Otherwise an admin sets a new password under **Admin → Accounts**. |
| Passkey does not work after changing the address | Sign in with your password, or with **Forgot password?**, and add a new passkey. No password? Remove the variable `APP_URL`, sign in on the old address with the passkey, add a password, then set `APP_URL` again. |

More detail: [deployment.md](deployment.md), [providers.md](providers.md), [troubleshooting.md](troubleshooting.md).
