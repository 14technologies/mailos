# Deployment and configuration

This guide covers Cloudflare deployment, runtime configuration, database backups, and application updates.

## Overview

1. **Deploy the app** with the Deploy to Cloudflare button, under the name `mailos`.
2. **Complete setup** in the deployed app: connect Cloudflare, connect your domain and create the first admin account.
3. **Turn on sending** with Resend, Amazon SES or Cloudflare Email Sending; see [Sending and receiving providers](providers.md).

The [admin handbook](handbook.md) has the same steps with every screen explained. This page holds the technical detail.

## Step 1: Deploy MailOS

You need a Cloudflare account with your domain on it and with R2 turned on once (**Storage & databases → R2 → Overview**; Cloudflare may ask for a card), and a GitHub account.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/14technologies/mailos)

1. Click the button and sign in.
2. Choose the Cloudflare account that owns your domain and connect GitHub. Cloudflare makes your own copy of the repository there.
3. Leave the app name as `mailos`: Email Routing sends incoming mail to a Worker with that name.
4. Deploy, and wait until Cloudflare has created the database, bucket and queues.

### Web Push

Notifications for new mail and calendar reminders need no setup. MailOS creates
its own key pair the first time it is needed and keeps it in the private R2
bucket, so it stays the same across deployments.

To use your own keys, run `npm run push:keys` once, store `VAPID_PRIVATE_KEY` as
a Worker secret and set `VAPID_PUBLIC_KEY` and `VAPID_SUBJECT` as Worker
variables. The subject is a `mailto:` address or the public HTTPS URL of the
installation. These values win over the stored pair. After a change of keys,
each browser subscribes again the next time its user opens the notification
settings.

## Step 2: Complete setup

Open the deployed Worker's address. MailOS opens `/setup` by itself.

1. **System.** Press **Open Cloudflare with MailOS’s permissions filled in**, create the token, paste it and press **Connect**. MailOS lists what the token can do. It then creates the tables in the empty D1 database.
2. **Domain.** Enter a domain that uses Cloudflare DNS on the same account. MailOS turns on Email Routing and writes the DNS records.
3. **Account.** Choose the first address, a password or passkey, and a recovery email. This is the first admin account.

To keep the data in PostgreSQL, MySQL, Turso/libSQL or another database instead of D1, set `DATABASE_URL` (and `DATABASE_DRIVER` when it cannot be inferred) as a Worker variable or secret before running setup. See [Databases](databases.md).

### Token permissions

The link in setup fills these in. Use the list to check a token, or to make one by hand under **Manage Account → Account API Tokens**.

| Permission | Access | Needed for |
| --- | --- | --- |
| Zone → Zone | Read | Finding your domain |
| Zone → DNS | Edit | Mail records; replacing old MX records after you confirm |
| Zone → Zone Settings | Edit | Turning on Email Routing |
| Zone → Email Routing Rules | Edit | Delivering each address to MailOS |
| Account → Email Routing Addresses | Edit | Forwarding to outside addresses |
| Zone → Workers Routes | Edit | The sign-in address `mail.<domain>` |
| Account → Workers Scripts | Edit | The sign-in address `mail.<domain>` |
| Account → Email Sending | Edit | Only for Cloudflare Email Sending |

You can also set the token yourself as the Worker secret `CF_TOKEN`; it then wins over the one entered in setup. Paste only the token, not its ID and not the word `Bearer`. This is a different token from the one Cloudflare uses to deploy the Worker.

## Step 3: Turn on sending

Receiving works after setup. To send, open **Admin → Domains → Show details → Setup sending email** and choose a service. Resend is free for 100 emails a day; Cloudflare Email Sending needs a Workers Paid plan. The steps for each are in [Sending and receiving providers](providers.md).

To connect more domains later, open **Admin → Domains → New domain**, enter the domain and choose the receiving service. The Cloudflare token is needed in every case, because Cloudflare manages the domain's DNS.

Resend and SES receive mail by calling your app, so set `APP_URL` to the app's public HTTPS address before setting them up for receiving.

### Sign-in address (`mail.<domain>`)

When a domain is connected, MailOS attaches `mail.<domain>` to this Worker as a [Cloudflare Custom Domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), so people sign in at their own address. This needs **Zone → Workers Routes: Edit** and **Account → Workers Scripts: Edit** on the token. Without them, or when `mail.` already has a DNS record, mail setup still completes and **Admin → Domains → Sign-in address** explains what to fix, with a **Set up** button to retry. Docker/Node installs and domains with skipped DNS are not changed. Set `APP_URL` to the new address afterwards. Customer-facing steps: [handbook.md](handbook.md).

---

## Deploy with an AI coding agent

Paste the prompt below into an agent with terminal access. Give it your Cloudflare account ID and **two separate scoped API tokens** through the agent's secret input. Never put them in a public chat, repository, or committed file.

- **Deployment token** (Wrangler uses it as `CLOUDFLARE_API_TOKEN`): scope it to the target account with **Workers Scripts Edit** (or **Workers Admin** if you see Cloudflare's newer roles), **D1 Edit**, **Workers R2 Storage Edit**, **Queues Edit**, and **Account Settings Read**. Add **Workers Routes Edit** for the target zone only if the agent should attach a custom domain or route. See Cloudflare's [token permissions](https://developers.cloudflare.com/fundamentals/api/reference/permissions/) and [Workers roles](https://developers.cloudflare.com/workers/authorization/workers/).
- **Runtime token** (stored as the Worker secret `CF_TOKEN`): use the [token permissions](#token-permissions) above. It must cover the zones you will connect in MailOS.

```text
Install MailOS from https://github.com/14technologies/mailos in my Cloudflare account.
Ask me for my Cloudflare account ID, a scoped deployment API token, and a separate
runtime CF_TOKEN through a secret input. Never print, commit, or place either token
in a command argument or a tracked file. Use the deployment token only for Wrangler
authentication (CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID).

Read README.md, docs/deployment.md, and wrangler.jsonc first. Keep the Worker name
exactly mailos. In the selected account, create or reuse the D1 database
mailos, R2 bucket mailos-raw, and Queues mailos-inbound,
mailos-outbound, and mailos-agent. Set the D1 database_id in the local
Wrangler config without committing that account-specific ID. Install dependencies,
run npm run deploy, and set the runtime CF_TOKEN as a Worker secret. Do not run
remote D1 migrations manually; the /setup flow initializes the database.

Give me the deployed URL and any remaining Cloudflare account actions. I will
open /setup, create the first admin account, and connect my domain there.
```

## Manual deployment

Install dependencies, configure the Cloudflare bindings in `wrangler.jsonc`, and run:

```bash
npm install
npm run deploy:local
```

The local deploy command builds with vinext and uploads the complete Worker with Wrangler. The Cloudflare Vite plugin generates `dist/server/wrangler.json` and redirects Wrangler to that build. It does not modify D1. The complete Worker is required because `worker.ts` also handles inbound email, queues, scheduled backups, and the real-time Durable Object.

For manual recovery, pending migrations can still be applied with:

```bash
npm run db:migrate:remote
```

Remote migrations require the target account's `database_id` in your local `wrangler.jsonc`. Do not commit an account-specific database ID to a reusable repository.

## Object storage (R2, Backblaze B2 or AWS S3)

Raw mail, attachments, Drive files, avatars, branding icons, JMAP uploads and backups all live in one bucket. By default that is the `BUCKET` R2 binding in `wrangler.jsonc`. To use Backblaze B2 instead, set four Worker variables (as secrets, or in `.dev.vars` locally):

| Variable | Example | Purpose |
| --- | --- | --- |
| `B2_KEY_ID` | `004abc...` | Application key ID |
| `B2_APPLICATION_KEY` | `K004...` | Application key secret |
| `B2_BUCKET` | `mailos` | Bucket name |
| `B2_ENDPOINT` | `s3.us-west-004.backblazeb2.com` | S3-compatible endpoint from the bucket page; the region is read from it |

```bash
npx wrangler secret put B2_KEY_ID
npx wrangler secret put B2_APPLICATION_KEY
npx wrangler secret put B2_BUCKET
npx wrangler secret put B2_ENDPOINT
```

To use AWS S3 instead, set `S3_BUCKET`, `S3_REGION` and credentials: `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`, which fall back to `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` so one IAM user can serve SES and storage. The bucket must be private and in the named region; the IAM user needs `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` and `s3:AbortMultipartUpload` on `arn:aws:s3:::<bucket>/*`. If both are configured, B2 wins.

When all four B2 variables (or the S3 ones) are present that storage replaces R2 everywhere; with any missing, R2 stays in use (a partial setup is reported by `GET /api/v1/storage`). The R2 binding can stay in `wrangler.jsonc` and is simply unused. Use a bucket-restricted application key with read and write access, and keep the bucket private. Notes:

- **Switching does not copy data.** Objects already in R2 are not moved; copy them to the bucket first (for example with `rclone`, keeping the same keys) or old mail bodies, attachments and Drive files will report as missing.
- **Drive upload parts** are buffered one at a time in the Worker (64 MB each). B2 and S3 require every part but the last to be at least 5 MB, which holds.
- **Lifecycle.** Set the bucket's lifecycle rule to keep only the last version and to delete unfinished large files after a few days, as R2 would abort incomplete multipart uploads.
- **Test it** with `POST /api/v1/storage` (admin key with the `storage` scope), or the `manage_storage` MCP tool with `action: "test"`; it writes, reads and deletes a small object.

## Database backups

MailOS exports its D1 records as JSON and stores the backup files in the configured storage bucket (R2, or Backblaze B2 when configured). A cron trigger in `wrangler.jsonc` runs daily at 02:00 UTC and applies the schedule selected under **Admin → Backups**. Manual backups run the same record export directly from the admin API.

Deploy the complete Worker with `npm run deploy` whenever the cron trigger is added or changed.

After upgrading an existing installation and confirming the cron trigger is active, the old Workflow (created under the product's former name, Mailflare) can be removed with `npx wrangler workflows delete mailflare-database-backup`. Deleting it also removes its historical Workflow instances; backup files in storage and rows in MailOS's backup history are unaffected.

## Email assistant and MCP

The assistant uses the Workers AI `AI` binding and a separate `mailos-agent` queue. Provision the queue in the Cloudflare account before deploying a configuration that declares it, and apply migration `0032_add_agentic_mail.sql` before opening the new UI on an existing database. The five-minute cron recovers pending auto-draft work; the 02:00 UTC cron still runs backups.

With MailOS Pro or Team the assistant is on by default and uses Workers AI; **Admin → Agent** changes the provider or turns it off. In the inbox, **Assistant → Settings** sets a mailbox's reviewer and writing instructions. Auto-drafting is a separate opt-in. It skips spam, automated mail, and mailboxes with out-of-office replies enabled. Generated replies appear as ordinary drafts assigned to the reviewer. The reviewer must open the draft and confirm the exact content before delivery.

AI apps connect to `https://<your-mailos-origin>/mcp`, either by signing in (Claude, ChatGPT) or with a key made in **Settings → API keys** with **Allow MCP access**. The key is shown once. What a connection may do, including sending without asking, is chosen when it is made; see [Email assistant and MCP](email-assistant-and-mcp.md). MCP does not need Workers AI.

## Updating MailOS

The **Update MailOS** button in the admin dashboard dispatches `.github/workflows/deploy-update.yml` in the installation repository. The workflow replaces the installation branch's complete tracked tree with the latest upstream source, commits that replacement, and pushes it. This avoids merge conflicts between independently created installation and upstream histories. Your own `wrangler.jsonc` settings are kept: the Worker name, account, address, variables, database, bucket and queues (`scripts/keep-install-config.mjs`). Other committed files and code changes that are only in your copy are removed on purpose. Repository variables, secrets and other GitHub or Cloudflare settings stay unchanged. A connected Cloudflare Git integration then builds and deploys the change.

### Auto update

Create a fine-grained personal access token for the installation repository with these repository permissions:

| Permission | Access | Used for |
| --- | --- | --- |
| Actions | Read and write | Dispatching `deploy-update.yml` from the MailOS admin dashboard |
| Contents | Read and write | Committing and pushing the upstream source into the installation repository |
| Workflows | Read and write | Replacing files inside `.github/workflows` during an update |

Configure the token and repository details in both Cloudflare and GitHub:

| Location | Name | Type | Value |
| --- | --- | --- | --- |
| Cloudflare Worker | `GITHUB_UPDATE_TOKEN` | Secret | The fine-grained personal access token |
| Cloudflare Worker | `GITHUB_UPDATE_REPO` | Variable | The installation repository in `owner/repository` format |
| Cloudflare Worker | `GITHUB_UPDATE_REF` | Optional variable | The installation branch to update; omit it to use the repository's default branch |
| GitHub repository → Actions | `MAILOS_UPDATE_TOKEN` | Repository secret | The same fine-grained personal access token |
| GitHub repository → Actions | `UPDATE_SOURCE_REPOSITORY` | Optional repository variable | The upstream repository; defaults to `14technologies/mailos` |

The same token can be used for `GITHUB_UPDATE_TOKEN` and `MAILOS_UPDATE_TOKEN` when it has all three permissions above. Keep both values secret and limit the token's repository access to the installation repository.

Make sure `.github/workflows/deploy-update.yml` exists on the installation branch. If it is missing, create the file and copy its contents from the [canonical MailOS update workflow](https://github.com/14technologies/mailos/blob/main/.github/workflows/deploy-update.yml). If an older installation has a different updater, replace it with the latest canonical workflow once. A running workflow cannot create or replace itself until the current workflow has been installed manually.

After the GitHub Action completes successfully, wait for the connected Cloudflare deployment to finish before refreshing MailOS or applying pending database migrations. The workflow updates the repository first; the new application version is not live until Cloudflare completes its deployment.

Deployment and database migration are separate. After Cloudflare deploys a repository push or an admin-triggered update, open or refresh **Admin → Overview**. The **Application update** card shows any pending database migrations. Select **Update database** to apply them through the Worker's D1 binding. The same runner initializes a new database during setup.

If the Cloudflare dashboard has a custom deploy command containing `wrangler d1 migrations apply DB --remote`, remove that part and use `npm run deploy`.

Each migration and its `d1_migrations` history entry run in one D1 batch. If a migration fails, its changes are rolled back, the failed filename is shown, and it can be retried after the problem is corrected. Wrangler remains available as a manual recovery tool.

New application releases must remain compatible with the previous schema until an administrator applies their migrations. Prefer additive changes, keep old columns during the transition, and avoid making authentication or the admin settings page depend immediately on a newly added column. Plan a maintenance window for an incompatible schema change.

When adding a schema change, create a new uniquely named SQL file in `drizzle/migrations` and do not edit an applied migration. Build and development commands generate the Worker migration bundle from those files. `npm run db:bundle` can generate it explicitly.

## Pro and Team license

Enter a purchased Pro or Team key under **Admin → Licenses** and select **Activate**. Do this from the address you will keep, because a key works on one address. MailOS checks the key with the 14 Technologies store (`https://14technologies.com/wp-json/fourteen/v1/license/…`). Replies are Ed25519-signed; the store's public key is built into MailOS (`FOURTEEN_STORE_PUBLIC_KEY` in `src/lib/licenses/mailos-plans.ts`), so no variables are needed. A self-run store can override it with `FOURTEEN_LICENSE_PUBLIC_KEY` and `FOURTEEN_LICENSE_SERVER`. Apply all database migrations before activating a license.

What is stored: the last signed reply, a one-way hash of the key, and the key itself encrypted with AES-GCM. The encryption secret is made on first use and kept in the storage bucket (`config/encryption-secret`), not in the database. If it is lost, the license keeps working and the page asks for the key again.

How long a license runs:

- The license is checked every day at 02:00 UTC, so a renewal is picked up without any action. **Check license** does the same at once.
- A yearly plan that has ended keeps its paid features for 7 more days. After that they pause until the plan is renewed or another key is entered. Nothing is deleted, and nobody is signed out.
- A lifetime license does not end.
- If the store cannot be reached, nothing changes. A plan is only paused after the store has confirmed that it ended or was suspended. If no key is saved, the end date of the last signed reply counts.
- Installations activated before MailOS saved the signed reply keep working. **Admin → Licenses** asks for the key once.

On any plan an administrator can list, disable, delete, sign out and reset the existing accounts. After moving to a smaller plan everything stays; only adding more is refused until the numbers fit.

**Deactivate** frees the key for another address. If the key is not saved, enter it there, or free it under My Account on 14technologies.com.

## Installations from before the rename (Mailflare)

The product used to be called Mailflare. Older installations named the Worker, database, storage bucket and queues `mailflare`, `mailflare-raw`, `mailflare-inbound`, `mailflare-outbound` and `mailflare-agent`. New installations use `mailos`, `mailos-raw`, `mailos-inbound`, `mailos-outbound` and `mailos-agent`.

Settings, saved drafts, the language cookie, backups and the migration ledger written under the old names keep working. Cloudflare resources are different: **Cloudflare cannot rename a Worker, queue or bucket**, and a Worker deployed under a new name is a new Worker. If your installation still runs on the old names:

- **Keep them (recommended).** Your own `wrangler.jsonc` must name them: the Worker `name`, `CF_EMAIL_WORKER_NAME`, the D1 `database_name` and `database_id`, the bucket and the queues. **Update MailOS** carries them over. If you update by copying files, keep your own `wrangler.jsonc`. As a safeguard the build stops when a Worker called `mailflare` is built with a config for another name; see [Troubleshooting](troubleshooting.md#the-build-stops-this-worker-is-mailflare).
- **Move to the new names.** Create the `mailos-*` queues and bucket, copy the stored mail from the old bucket, deploy the Worker as `mailos`, set its secrets again, point the custom domain, the Email Routing rules and any Worker that calls it at `mailos`, and keep the old Worker until the new one is confirmed. Do this at a quiet time; mail waiting in the old queues is not carried over.
