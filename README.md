<p align="center"><img src="public/icon-192.png" alt="" width="96" /></p>

<h1 align="center">MailOS</h1>

<p align="center"><b>Free business email on your own domain.</b><br>
Mailboxes, calendar, booking page and file Drive for your whole team, running on your own Cloudflare account.<br>
Connect Claude, ChatGPT or any MCP app to read, search, sort and draft your mail, with only the permissions you allow.<br>
Free and open source, by <a href="https://14technologies.com">14 Technologies</a>.</p>

<p align="center">
<a href="https://14technologies.github.io/mailos/"><b>Try the live demo</b></a> ·
<a href="#install-free">Install free</a> ·
<a href="https://14technologies.com/wp-content/themes/14technologies-theme/assets/docs/mailos-setup-guide.pdf">Setup guide (PDF)</a> ·
<a href="docs/email-assistant-and-mcp.md">Connect Claude or ChatGPT (MCP)</a> ·
<a href="#support">Support</a>
</p>

<p align="center"><a href="https://deploy.workers.cloudflare.com/?url=https://github.com/14technologies/mailos"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare"></a></p>

<p align="center"><a href="https://14technologies.github.io/mailos/"><img src="screenshots/mailos-demo.gif" alt="MailOS in action: an email opens, AI sums it up and suggests a reply, and the reply opens ready to send" width="860"></a></p>

<p align="center"><a href="https://14technologies.github.io/mailos/#tour"><b>▶ Watch the one-minute tour</b></a> (computer and phone)</p>

## Screenshots

| | |
|---|---|
| <img src="screenshots/1.png" alt="Inbox with folders, stars and labels"><br>**Inbox** | <img src="screenshots/ai-summary.png" alt="An open conversation with an AI summary above it"><br>**AI summary** of a conversation (Pro and Team) |
| <img src="screenshots/reply.png" alt="Reply window with the message being answered shown above the text"><br>**Reply**, with the message you are answering in view | <img src="screenshots/campaign-ai.png" alt="New campaign form with the message written by AI"><br>**Campaigns**, with AI to write the message (Pro and Team) |
| <img src="screenshots/contacts.png" alt="Contacts with labels and lists"><br>**Contacts** with labels and lists | <img src="screenshots/4.png" alt="Calendar week view"><br>**Calendar** |
| <img src="screenshots/5.png" alt="Public booking page with free times"><br>**Booking page** for your clients | <img src="screenshots/6.png" alt="Drive with folders and files"><br>**Drive** |

<img src="screenshots/phone.png" alt="MailOS on a phone: inbox, an open email, campaigns and calendar">

The people and companies in these pictures are made up, and the AI answers are sample text.

## Free means free

MailOS is free to install and use. No trial, no card, no per-user fee.

| What you get free | |
|---|---|
| Mailboxes on your domain | 10 (info@, sales@, you@ …) |
| Apps | Windows, Mac, Linux, Android and iPhone, with new-mail notifications |
| Calendar | Events, invitations and reminders |
| Booking page | A public link where clients pick a free slot |
| Drive | 1 GB per person for files and sharing |
| Spam filter, rules, search | Included |
| Your data | Stays on your own Cloudflare account |

Sending and receiving cost nothing too: Cloudflare Email Routing receives mail free with no daily limit, and Resend's free tier sends up to 100 emails a day (3,000 a month). See [Sending limits](#sending-limits) to send more.

## Apps

MailOS has free apps for **Windows, Mac, Linux, Android and iPhone**. Each one opens your own MailOS server: enter your address once, then sign in.

<p><a href="https://14technologies.github.io/mailos/#apps"><b>⬇ Download the MailOS apps</b></a> · <a href="https://github.com/14technologies/mailos/releases/tag/apps-v1.0.0">all files on GitHub</a></p>

| Device | Install |
|---|---|
| Windows 10 and 11 | [Installer](https://github.com/14technologies/mailos/releases/download/apps-v1.0.0/MailOS-Windows-Setup.exe) · [Portable](https://github.com/14technologies/mailos/releases/download/apps-v1.0.0/MailOS-Windows-Portable.exe) |
| Mac (Apple silicon and Intel) | [MailOS-macOS.dmg](https://github.com/14technologies/mailos/releases/download/apps-v1.0.0/MailOS-macOS.dmg) |
| Linux | [AppImage](https://github.com/14technologies/mailos/releases/download/apps-v1.0.0/MailOS-Linux-x86_64.AppImage), `.deb` and `.rpm` on the [release page](https://github.com/14technologies/mailos/releases/tag/apps-v1.0.0) |
| Android 8+ | [MailOS-Android.apk](https://github.com/14technologies/mailos/releases/download/apps-v1.0.0/MailOS-Android.apk) (1.0.15) |
| iPhone and iPad | Open your MailOS address in Safari → Share → **Add to Home Screen** (push notifications on iOS 16.4+) |

The desktop apps stay near the clock when you close the window, so new mail still arrives as a notification, and show your unread count. They are not code-signed yet: on Windows choose **More info → Run anyway**, on a Mac right-click → **Open** the first time. Source: [`desktop/`](desktop/README.md), [`ios/`](ios/README.md), [`android/`](android/README.md).

## Sending limits

Receiving mail has no limit. Sending is limited by the service that sends your mail, not by MailOS. A recipient counts as one email, so one message to 3 people uses 3.

| Setup | Emails you can send |
|---|---|
| Resend free plan (the default) | 100 a day, 3,000 a month |
| Plus the free extra services (Mailjet, Brevo, SMTP2GO, Mailtrap, Mailgun) | up to about 1,050 a day, about 850 a day averaged over a month |
| A paid sending plan (Resend Pro, Amazon SES, Cloudflare Email Sending) | whatever the plan allows |

**Campaigns share this total with everyday mail.** When every service is full, campaign and scheduled emails wait and continue just after midnight UTC; an email you send right away fails with a message that the limit is reached. A single campaign sends at most 2,000 a day.

**To raise the limit:** add free keys under **Admin → Domains → Extra free sending**, or move to a paid sending plan and raise the **Emails a day** number for your domain's own service under **Limits and order** (it is preset to 100). Details in the [handbook](docs/handbook.md#more-free-emails-a-day-overflow-sending).

## Install free

You need a **domain** (for example `yourcompany.com`) and a **free Cloudflare account**. Don't have a domain? Buy one in Cloudflare. Bought it elsewhere? Add it to Cloudflare, then paste the two nameserver addresses Cloudflare shows into the place you bought it; your website and existing email keep working. You also need a free [Resend](https://resend.com) account for sending. Most people finish in about 20 minutes; new DNS settings can take up to an hour to work everywhere.

1. **Deploy.** Click **Deploy to Cloudflare** above. Keep the Worker name `mailos` (an internal name; changing it breaks mail routing).
2. **Connect Cloudflare.** Open the app. The setup screen links to Cloudflare with MailOS’s permissions already filled in; create the token there and paste it back. MailOS checks it and saves it, so there is no server setting to edit.
3. **Create your admin.** Create your admin account on the same screen.
4. **Connect your domain.** Add your domain, choose how to send (the Resend free tier is easiest; the app links to sign-up and API keys), then create your mailboxes.

You can check or replace the Cloudflare and Resend keys at any time in **Admin → Connections**. Prefer a server setting? A `CF_TOKEN` Worker secret still works and takes priority.

The illustrated [setup guide (PDF)](https://14technologies.com/wp-content/themes/14technologies-theme/assets/docs/mailos-setup-guide.pdf) walks through every screen. More options: [deployment guide](docs/deployment.md).

### Install with an AI agent

Paste this into an AI agent with terminal access (Codex, Cursor and similar):

```text
Install MailOS for me from https://github.com/14technologies/mailos on my Cloudflare account.

1. Read README.md, docs/deployment.md and wrangler.jsonc first.
2. Ask me for my Cloudflare account ID and a deploy token for Wrangler, using a secret input.
   Never print it, commit it, or pass it as a command argument.
3. Keep the Worker name exactly "mailos". Create or reuse the D1 database
   "mailos", the R2 bucket "mailos-raw", and the queues "mailos-inbound",
   "mailos-outbound" and "mailos-agent".
4. Install dependencies and run `npm run deploy`.
   Do not run remote database migrations yourself. The /setup page does that.
5. Give me the app URL and anything I still need to do. I will open the app, connect
   Cloudflare, create the admin account and connect my domain.
```

### Self-host with Docker

Runs as one container on any server, with SQLite and local files.

```bash
cp .env.docker.example .env.docker
docker compose up -d --build
```

See [self-hosting](docs/self-hosting.md).

### Gmail, Outlook and Thunderbird

The optional [MailOS bridge](bridge/) adds POP3 and SMTP so desktop and phone mail apps can sign in. It runs on any small Linux server.

## Features

- **Email**: plain emails that look like you typed them in Gmail, with an optional HTML mode and buttons for designed ones; personal and shared mailboxes on your domain, conversations, instant search, snooze, follow-up reminders, read receipts, signatures and profile pictures.
- **AI in the inbox** (Pro and Team): a short summary of a conversation with what is waiting on you, three suggested replies, and **Write with AI** for the rest. Nothing is sent until you press Send.
- **Phone layout**: full-screen emails, a Back button on every screen, swipe from the left edge to go back, and Inbox, Drafts, Sent and Campaigns one tap away.
- **Routing rules**: store, forward, reject or sort incoming mail.
- **Contacts**: an address book of customers and leads with labels, lists, notes, and CSV or Excel import and export. A website can add its customers itself through a small [API](docs/api.md#website-contacts).
- **Campaigns**: send one personal email to each person on a contact list or an Excel or CSV file, with designed emails (logo, heading, button, footer), a test send first, sending speeds to pick from, pause and resume. On Pro and Team, AI can write the subject and message from one line.
- **Works with Claude and ChatGPT**: paste your MailOS address into Claude (Free plan too), ChatGPT or any MCP app, sign in, and let the AI read, sort, draft, send, schedule and run campaigns, with the permissions you choose.
- **More free sending**: when Resend's free 100 a day are used, MailOS continues on the free Mailjet, Brevo, SMTP2GO, Mailtrap and Mailgun plans (up to about 1,050 a day); paste a key and it sets up the DNS itself.
- **Several accounts**: stay signed in to more than one mailbox and switch from your profile picture.
- **Sender logo (BIMI)** for every domain, and an optional **IMAP/SMTP bridge** for Outlook, Apple Mail and Thunderbird.
- **Calendar**: repeating events with time zones; attendees get email invitations.
- **Booking**: a public link so anyone can book a free time on your calendar.
- **Drive**: store and share files.
- **Apps** for Windows, Mac, Linux, Android and iPhone, with new-mail notifications and an unread count.
- **Admin**: users, domains, API keys, webhooks, audit logs and backups.
- **Import**: bring in mail from IMAP, Gmail Takeout, `.eml` and `.mbox` files.
- **Flexible hosting**: Cloudflare Workers or Docker; D1, PostgreSQL, MySQL or Turso; R2, Backblaze B2 or AWS S3.
- **33 languages**, including English, Español, Français, Deutsch, العربية, 日本語 and 中文.

## Optional upgrade

Most small teams never need one. If you grow past 10 mailboxes, **MailOS Pro** and **MailOS Team** add more mailboxes and logins, extra domains, more Drive space, the AI assistant, your own branding and priority help. A licence key unlocks them in **Admin → Licenses**; nothing is reinstalled.

| Plan | Price |
|---|---|
| Pro, yearly | Rs 10,999 a year: [buy](https://14technologies.com/checkout/?product=mailos-pro&plan=yearly) |
| Pro, lifetime | Rs 79,999 once: [buy](https://14technologies.com/checkout/?product=mailos-pro&plan=lifetime) |
| Team, yearly | Rs 26,999 a year: [buy](https://14technologies.com/checkout/?product=mailos-team&plan=yearly) |

**After you buy:** the licence key arrives by email once payment is confirmed (also under **My Account** on 14technologies.com). Open your MailOS address, sign in as admin, go to **Admin → Licenses**, choose the plan, paste the key and press **Activate**. Details at [14technologies.com/products/mailos](https://14technologies.com/products/mailos/).

## Support

- **Questions and bugs:** [GitHub Issues](https://github.com/14technologies/mailos/issues)
- **Setup help:** the [setup guide (PDF)](https://14technologies.com/wp-content/themes/14technologies-theme/assets/docs/mailos-setup-guide.pdf), or ask 14 Technologies to set it up with you at [14technologies.com](https://14technologies.com/products/mailos/)

## Local development

```bash
cp .dev.vars.example .dev.vars
npm install
npm run db:migrate:local
npm run dev
```

Add your Cloudflare credentials to `.dev.vars`, then open [localhost:3000](http://localhost:3000). Run `npm run db:seed` to load sample data. A schema change needs a migration for each database type; see [Databases](docs/databases.md#migrations).

## Documentation

- [Deployment and configuration](docs/deployment.md)
- [Databases](docs/databases.md)
- [Sending and receiving providers](docs/providers.md)
- [API and integrations](docs/api.md)
- [Email assistant and MCP](docs/email-assistant-and-mcp.md)
- [Adding a language](docs/localization.md)
- [Troubleshooting](docs/troubleshooting.md)

## Licence

MailOS is made by [14 Technologies](https://14technologies.com) and released as open source under the [GNU AGPL v3](LICENSE): you may use, change and share it, and if you run a changed version for others you must share your changes under the same licence. See [NOTICE](NOTICE).
