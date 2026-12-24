# API and integrations

MailOS exposes APIs for domain, account, and mailbox management, and for sending email. Authentication and mailbox permissions still apply to these routes.

## Domain management

Adding or removing a domain from MailOS also updates Cloudflare Email Routing and sending resources. Each domain has a `sendingProvider` and a `receivingProvider` (`none`, `cloudflare`, `resend` or `ses`); see [Sending and receiving providers](providers.md).

| MailOS route | Purpose |
| --- | --- |
| `GET /api/domains` | List connected domains |
| `POST /api/domains` | Connect a domain and configure Cloudflare |
| `GET /api/domains/[id]` | Get a connected domain |
| `DELETE /api/domains/[id]` | Remove a domain and clean up its Cloudflare resources |
| `GET /api/domains/[id]/dns` | View its routing and sending DNS status |
| `PUT /api/domains/[id]/sending` | Choose the sending provider (`{ provider: "none" \| "cloudflare" \| "resend" \| "ses" }`) |
| `PUT /api/domains/[id]/receiving` | Choose the receiving provider (same values) |
| `GET /api/domains/[id]/sending`, `GET /api/domains/[id]/receiving` | Which providers still have configuration for the domain |
| `DELETE /api/domains/[id]/sending`, `DELETE /api/domains/[id]/receiving` | Remove an unselected provider's configuration (`{ target }`) |
| `GET/POST /api/domains/[id]/resend`, `/api/domains/[id]/ses` | Sending status, setup, verify and test email for Resend or SES |
| `GET/POST /api/domains/[id]/receiving/[provider]` | Receiving checklist and setup for `resend` or `ses`; `POST` also accepts `cloudflare`, and answers `409 MX_CONFLICT` with the records until called with `{ replaceMx: true }` |
| `GET/PUT/DELETE /api/admin/resend-key` | The shared Resend API key (primary administrator) |
| `GET/PUT/POST/DELETE /api/admin/aws` | The shared AWS credentials: `PUT` validates before saving and `POST` re-checks permissions (primary administrator) |

The hostname must be the apex of a zone available to the configured Cloudflare credentials, or a subdomain of that zone. Creating a mailbox also creates the Cloudflare Email Routing rule that delivers its address to the `mailos` Worker.

### Domain management over the API

The same operations are available to scripts through admin API keys with the `domains` scope, using `Authorization: Bearer <key>`. Create these keys in Admin > API keys. The owner must retain the admin role; personal mail keys from Settings cannot grant domain access.

| MailOS route | Purpose |
| --- | --- |
| `GET /api/v1/domains` | List connected domains with their DNS status |
| `POST /api/v1/domains` | Connect a domain and configure Cloudflare (`{ hostname, enableRouting?, enableSending?, replaceMxRecords?, receivingProvider?, sendingProvider? }`; `receivingProvider` defaults to `cloudflare`, and with another value Email Routing is not enabled. `sendingProvider` defaults to `cloudflare` (or `none` when `enableSending` is `false`), and the Cloudflare sending subdomain is only created for `cloudflare`) |
| `GET /api/v1/domains/[id]` | Get a connected domain |
| `DELETE /api/v1/domains/[id]` | Remove a domain and clean up its Cloudflare resources |
| `GET /api/v1/domains/[id]/dns` | View its routing, sending and authentication DNS status |
| `POST /api/v1/domains/[id]/dns/setup` | Create a missing record (`{ record: "mx" \| "spf" \| "dkim" \| "dmarc", replaceMx? }`). When the domain already has other MX records, answers `409 { error, code: "MX_CONFLICT", records }`; repeat with `replaceMx: true` to replace them |

`GET /api/v1/domains` returns `{ domains, dns }`, where `dns[id].auth` reports `ok` / `missing` / `unknown` for MX, SPF, DKIM and DMARC. `GET /api/v1/domains/[id]/dns` returns the full audit, including the names queried and the values found. The `setup` route provisions MX/SPF through Email Routing, DKIM through the sending subdomain, and a `v=DMARC1; p=none` TXT for DMARC; on a self-hosted install where DNS is managed manually it returns an error, since MailOS cannot write the zone.

### Inbound provider endpoints

Resend and Amazon SES deliver mail by calling the app, so these routes are public and authenticate themselves rather than using a session or API key:

| Route | Authenticated by |
| --- | --- |
| `POST /api/inbound/resend` | The Svix signature of the webhook secret Resend returned when MailOS created the webhook |
| `POST /api/inbound/ses?token=…` | The secret token in the subscription URL, the SNS topic ARN, and reading the message from the account's own S3 bucket |
| `POST /api/inbound` | The HMAC from the Cloudflare relay Worker, used by self-hosted installs ([self-hosting](self-hosting.md)) |

## Calendar and booking

### Calendar

Each user has a personal calendar at **Calendar** in the dashboard. Events have a title, description, location, attendees, color, time zone and an optional repeat (`daily`, `weekly`, `monthly` or `weekdays`, with an end date and skipped occurrences). Changing or deleting a repeating event affects the whole series unless you choose a starting occurrence.

When you add attendees, MailOS emails each one an invitation with a calendar (`.ics`) file from the mailbox you choose, or from your main mailbox when you choose none, and sends updates and cancellations the same way. The answer lists addresses that could not be reached in `undelivered`. Events created, changed or deleted through MCP tools or the assistant record attendees but send no email. Each guest gets their own copy, so guests do not see each other. An event can have up to 50 guests, and a mail problem never undoes the change to the event.

A repeating event arrives in the guest's calendar as a repeating event, in its own time zone. Later changes keep the same calendar ID, so they replace the first invitation instead of adding another.

An event can have a reminder, from "At time of event" to one week before. The scheduled job sends it once per occurrence to every place the user has: open MailOS windows, browsers with notifications turned on, and the phone apps. It runs every five minutes on Cloudflare and every minute on a self-hosted server, so a reminder can arrive a few minutes late. A reminder that is more than 30 minutes past the start is not sent.

| MailOS route | Purpose |
| --- | --- |
| `GET /api/calendar/events?start=&end=` | List events in an ISO 8601 range (default: the next 31 days). Repeating events are returned once, with their rule |
| `POST /api/calendar/events` | Create an event (`{ title, startsAt, endsAt, description?, location?, attendees?, color?, repeat?, repeatDays?, timeZone?, mailboxId?, from? }`) |
| `PATCH /api/calendar/events/[eventId]` | Update an event or series. For a repeating event, pass an occurrence ID or `effectiveFrom` to change it from that occurrence onward |
| `DELETE /api/calendar/events/[eventId]` | Delete an event, or a series from an occurrence onward |

These routes accept the dashboard session or an API key (`Authorization: Bearer <key>`) with the **Read calendar** (`calendar:read`) or **Manage calendar** (`calendar:write`) scope, which you choose when creating the key in **Settings → API keys**. A key can only send invitations if it also has the `send` scope for the mailbox, and only when the request names it with `mailboxId` (and `from` when changing an event). MCP and the assistant use separate calendar tools, described in [Email assistant and MCP](email-assistant-and-mcp.md).

### Booking pages

Open **Booking** to create booking events: a name, link (slug), duration, location, weekdays, one or more daily time ranges, a time zone and an on/off switch. Two disabled templates (15 and 30 minute meetings) are offered to start from. Each user gets a booking username, derived from their email and unique across the instance; an administrator can change it. Booking events are served at `/book/<username>` (the list) and `/book/<username>/<event>` (one event), with no login.

A guest picks a slot, enters a name, email, optional extra guest emails and notes, and the booking is added to the host's calendar with the guest as attendee. Slots come from the host's availability: every 15 minutes inside the allowed ranges, up to 60 days ahead, at least an hour from now, and only where the host's calendar is free, repeating events included. The booking is inserted in one statement that re-checks for conflicts, so two guests cannot take the same slot. The page confirms on screen, and MailOS emails a confirmation with a calendar file to the guest and any extra guests, and a notice to each host. The emails come from a host's mailbox; without one that can send, the booking still stands.

Because the page is public, it is limited: 10 attempts a minute for each network address, 5 bookings a day for each email address with one host, and confirmations for up to 100 bookings a day for each host. The emails to the booker and guests use fixed wording. The booker's name and notes only go to the hosts.

On a Team license an administrator can add other users as hosts of a booking event. The booking is created on every host's calendar, and a slot is offered only when all hosts are free.

| MailOS route | Purpose |
| --- | --- |
| `GET /api/booking`, `POST /api/booking` | List or create the signed-in user's booking events |
| `PATCH /api/booking/[eventId]`, `DELETE /api/booking/[eventId]` | Update or delete one |
| `PATCH /api/booking/settings` | Change the booking username (administrators) |
| `GET /api/public/booking?username=` | Public: the host's name and enabled events |
| `GET /api/public/booking/[eventId]?username=` | Public: one event and its open slots |
| `POST /api/public/booking/[eventId]?username=` | Public: book a slot (`{ name, email, startsAt, guestEmails?, notes?, timeZone? }`; at most 10 extra guests) |

## Account and mailbox management

Admin > API keys can also grant the `accounts`, `mailboxes`, `storage` and `contacts:write` scopes independently. These routes use `Authorization: Bearer <key>` and require the key owner to retain the admin role; adding or updating accounts also needs the right to manage users. Adding an account, or enabling a disabled one, requires a Pro or Team license (Pro is limited to its login seats); creating a shared mailbox requires a Team license. Listing, reading, updating and disabling accounts never needs a license. When the plan is the reason for a refusal, the answer is HTTP 403 with `"code": "PLAN_LIMIT"`. Each key can access only accounts created by its owner and mailboxes owned by those accounts or the admin.

The `storage` scope reports and tests object storage: `GET /api/v1/storage` returns `{ storage: { provider: "backblaze" | "s3" | "r2" | "files", configured, bucket, endpoint }, warning }` (credentials are never returned; `warning` explains a half-set `B2_*` configuration), and `POST /api/v1/storage` round-trips a small object and returns `{ ok, error?, latencyMs, storage }` (HTTP 502 on failure). Backblaze B2 (`B2_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET`, `B2_ENDPOINT`) or AWS S3 (`S3_BUCKET`, `S3_REGION`, credentials) replaces R2 for all stored objects when configured.

Admin API keys cannot read or send mail. Enable **Allow MCP access** when creating an admin key to use its selected `domains`, `accounts`, `mailboxes`, and `storage` permissions through `/mcp`. The `manage_domains`, `manage_accounts`, `manage_mailboxes`, and `manage_storage` (`status`, `test`) tools expose the corresponding management actions below. Admin MCP keys do not expose mail tools, and **Save website contacts** needs a standard key (creating an MCP key with `contacts:write` answers `400`). Use Settings > API keys for mail and mail MCP access.

| Scope | MailOS route | Purpose |
| --- | --- | --- |
| `accounts` | `GET /api/v1/accounts` | List managed accounts |
| `accounts` | `POST /api/v1/accounts` | Create an account and its mailbox (`{ username, domainId, password, useAllDomains?, aliases? }`). Administrators are added in MailOS, not over the API |
| `accounts` | `GET /api/v1/accounts/[id]` | Get a managed account |
| `accounts` | `PATCH /api/v1/accounts/[id]` | Update an account (`{ name, role, disabled, canManageMailboxes, calendarEnabled?, driveEnabled?, forwardingEmail?, password? }`). The password of the owner or of any other administrator cannot be changed over the API or MCP, and neither can who is an administrator or where an administrator's email is forwarded: the answer is `403` |
| `mailboxes` | `GET /api/v1/mailboxes` | List managed mailboxes |
| `mailboxes` | `POST /api/v1/mailboxes` | Create a mailbox (`{ domainId, localPart, displayName?, type?, ownerUserId? }`) |
| `mailboxes` | `GET /api/v1/mailboxes/[id]` | Get a managed mailbox |
| `mailboxes` | `PATCH /api/v1/mailboxes/[id]` | Update mailbox settings |
| `mailboxes` | `DELETE /api/v1/mailboxes/[id]` | Delete a mailbox and its routing rule |
| `storage` | `GET /api/v1/storage` | Active object storage (R2, Backblaze B2, AWS S3 or local files) |
| `storage` | `POST /api/v1/storage` | Write, read and delete a test object to verify storage |
| `contacts:write` | `POST /api/v1/contacts/upsert` | Add or update a contact by email |
| `contacts:write` | `GET /api/v1/contacts/ping` | Check that a key works |

### Website contacts

A website can save its customers and leads in MailOS **Contacts**. Create the key in **Admin > API keys** with only **Save website contacts** ticked (untick **Manage domains**, which starts ticked). The key is shown once, and revoking it there stops the website at once. Contacts go into the address book of the administrator who created the key, so an email address is unique within that account.

```bash
curl -X POST https://mail.example.com/api/v1/contacts/upsert \
  -H "Authorization: Bearer <key>" -H "Content-Type: application/json" \
  -d '{"email":"ana@example.com","name":"Ana","tags":["MailOS customer"],"remove_tags":["Cold lead"],"lists":["Customers"],"remove_lists":["Cold leads"],"source":"website","note":"Order 1042","external_id":"1042"}'
```

| Field | Meaning |
| --- | --- |
| `email` | Required. Matched without regard to case. |
| `name`, `phone`, `company`, `external_id` | Replace the stored value. Fields that are missing, empty or `null` leave it alone. At most 200 characters (`phone` 50). |
| `source` | Where the person came from (100 characters). The first one is kept. |
| `note` | Added to the notes with the date (5,000 characters). The same note is not added twice. |
| `tags`, `lists` | Labels and lists to add the contact to, created when missing. Up to 20 of each; names of up to 50 and 100 characters. |
| `remove_tags`, `remove_lists` | Labels to take off and lists to leave, with the same limits. Names that do not exist are ignored. A name that is also in `tags` or `lists` is removed. |

Answers: `200 { id, created }`; `401 { error }` for a missing, wrong or revoked key, or one without `contacts:write`; `422 { error }` for invalid input or a body over 64 KB; `429 { error }` with `Retry-After: 60` past about 120 requests a minute. Repeating a request is safe, so retry on `429`, `5xx` and network errors. `GET /api/v1/contacts/ping` answers `200 { "ok": true }`.

### Choose aliases when creating an account

In **Admin > Accounts > New account**, the primary address is assigned by default.
Add optional aliases by choosing each username and domain, or enable **Use all domains**
to also receive and send as the primary username on every available active domain owned
by the same admin, including domains added later.

The dashboard, admin API, and MCP `manage_accounts` create action share the same
creation handler. For example, this API body creates `sam@example.com` with just
`sales@example.net` as an additional alias:

```json
{
  "username": "sam",
  "domainId": "dom_example_com",
  "password": "REPLACE_WITH_A_STRONG_PASSWORD",
  "useAllDomains": false,
  "aliases": [
    { "domainId": "dom_example_net", "localPart": "sales" }
  ]
}
```

Pass the same object as `data` to `manage_accounts` with `action: "create"`.
`aliases` defaults to an empty list. Alias domains must
be active and owned by the admin creating the account. Duplicate addresses and conflicts
with existing mailboxes or aliases are rejected, including equivalent dot/plus variants.
An alias shares its mailbox's delivery, message storage, and sending permissions.

For backward compatibility, API/MCP requests that omit `useAllDomains` still default
to `true`; pass `false` explicitly for primary-only or selected-alias accounts. The
dashboard sends `false` unless the checkbox is enabled. This changes initial address
assignment, not existing mailbox management permissions. Existing accounts are not
modified and no database migration is required.

Creation validates all selected addresses before provisioning. Account, mailbox, and
alias records are inserted atomically. If Cloudflare routing fails, the new records
are removed and routing changes from that attempt are rolled back, preserving existing
rules. If cleanup itself fails, the response reports that manual checking is needed.

## Sending email

Send email through `POST /api/v1/send`, with a key that has the **Send mail** (`send`) permission. `to`, `cc` and `bcc` accept either a comma-separated header string or an array of addresses; each entry may carry a display name (`"Maya Chen" <maya@example.net>`). A message can reach up to 50 recipients across the three fields. Attachments are optional and use Base64-encoded content:

```json
{
  "from": "support@example.com",
  "to": ["user@example.net", "\"Maya Chen\" <maya@example.net>"],
  "cc": "ops@example.com",
  "bcc": ["audit@example.com"],
  "subject": "Report",
  "text": "Attached.",
  "attachments": [
    {
      "filename": "report.pdf",
      "type": "application/pdf",
      "contentBase64": "<base64 data>"
    }
  ]
}
```

The mailbox to send from is found from the `from` address: a mailbox's own address, one of its aliases, or its name on another domain when it uses all domains. The key must include that mailbox and its owner must be allowed to send from it. Pass `mailboxId` to choose the mailbox yourself; its ID is under **Settings → API keys → Mailbox IDs**. Without `mailboxId`, an address that fits no mailbox (or more than one) answers `400`.

| Field | Meaning |
| --- | --- |
| `from`, `to`, `subject` | Required |
| `cc`, `bcc` | More recipients |
| `text`, `html` | The body: plain text, HTML or both, up to 2 MB each |
| `mailboxId` | Optional, see above |
| `scheduledAt` | Send later: a UTC time that ends in `Z`, such as `2026-12-20T09:00:00Z`. A time in the past sends at once |
| `trackOpens` | `true` counts opens |
| `followUpDays` | 1 to 30: remind the sender if nobody replies in that many days |
| `attachments` | Up to 10 files |

When the daily sending limit is reached, an email sent right away through the API is refused with the reason. A scheduled email that comes due on such a day is held and goes out after midnight UTC. In the dashboard, a new email is held the same way: `POST /api/send` answers with `held: true` and the new `scheduledAt`, and the email is listed under **Scheduled** with the reason and **Send now**.

The scheduled job checks the sending queue every five minutes. An email that should have left is queued again. One that stopped halfway is sent again only if it never reached the sending service; otherwise it is marked as failed, so it is never sent twice.

The answer is `200 { messageId }`, or `{ messageId, scheduled: true, scheduledAt }` for a scheduled send. Errors are `400` (invalid request), `401` (wrong key or no `send` permission), `403` (not allowed to send from this mailbox or address), `404` (the key does not include the mailbox) and `413` (over 40 MB).

To send a reply that threads correctly in the recipient's client, pass the parent's Message-ID as `inReplyTo` and its chain as `references` (a header string or an array). MailOS writes the `In-Reply-To` and `References` headers, files the sent copy in the same conversation, and stores `threadId`, `inReplyTo` and `references` on every message.

```json
{
  "from": "support@example.com",
  "to": "user@example.net",
  "subject": "Re: Report",
  "text": "Thanks, received.",
  "inReplyTo": "<CAF1abc@mail.example.net>",
  "references": ["<CAF0root@mail.example.net>", "<CAF1abc@mail.example.net>"]
}
```

`GET /api/messages/{id}/thread` (session auth) returns every stored message in the same conversation, oldest first, excluding drafts and trash. `GET /api/messages?group=thread` collapses a list to one row per conversation (its newest message matching the filter) and adds `threadCount`, `threadUnread` and `threadMessageIds`, the ids that row stands for within the current filter, so bulk actions can act on the whole conversation.

`POST /api/messages/bulk` (session auth) with `action: "delete"` permanently removes the given messages, including their raw MIME and attachment objects, but only those already in Trash or Spam; others are skipped and counted in `skipped`. `POST /api/messages/empty` with `{ mailboxId, folder: "trash" | "spam" }` permanently deletes that folder's messages in batches of 100 and returns `{ deleted, remaining }`; call it again until `remaining` is 0. Both write an `email.delete` audit entry per message with `permanent: true`.

Each user can also choose **Settings > Inbox > Trash and Spam clean-up** to delete Trash and Spam automatically after a number of days (`GET`/`PATCH /api/settings/trash-retention` with `{ days: number | null }`, 1 to 365, `null` for never). It applies to messages in mailboxes the user owns. `messages.trashed_at` records when a message entered either folder; database triggers keep it current, and the scheduled maintenance run deletes expired messages in batches of 200, with `source: "retention"` in the audit entry.

Messages composed in MailOS are sent as HTML with a plain-text alternative derived from it. Quoted or forwarded content is wrapped in `<div class="mailos-quote" data-mailos-quote="1">` so the reader can fold it. `POST /api/drafts` accepts `forwardOfMessageId`, which copies that message's attachments onto the new draft; `DELETE /api/drafts/{id}/attachments/{attachmentId}` removes one, and `POST /api/send` with `draftId` sends the draft's stored files along with any uploaded in the request.

The dashboard composer accepts up to 10 attachments. An administrator sets the outgoing per-file and combined limit from 1 to 25 MB on **General** (`/general`); the default is 25 MB. Attachment metadata is stored in D1 and file content is stored in R2. Normal message downloads require access to the mailbox containing the message.
The limits below apply to domains that send through Cloudflare. Resend and Amazon SES take attachments directly, within the same administrator limit. Cloudflare Email Sending limits the entire encoded message, including attachments, to 5 MiB for general recipients, or 25 MiB for verified destination addresses. To stay under the general limit, files over 3 MB and smaller files that would exceed the message budget are sent as R2 download links. The recipient can download them for 30 days; anyone with the link can access the file during that time. The outgoing cap still applies to those files. Cloudflare also limits recipient count to 50, subject length to 998 characters, and headers to 16 KB.
Incoming mail that exceeds the attachment count or 25 MB decoded attachment limit is rejected during delivery, so the sender's mail provider can report a delivery failure. Cloudflare Email Routing also limits the entire raw message to 25 MiB, including MIME encoding, and may reject it before MailOS runs.

## JMAP

MailOS serves [JMAP](https://jmap.io) (RFC 8620 core and RFC 8621 mail, plus submission) so external mail apps can read and send mail. Discovery is at `/.well-known/jmap`, which redirects to `/jmap/session`. Authenticate with an API key that has the `jmap` scope, either as `Authorization: Bearer <key>` or as the password of HTTP Basic auth (the username is ignored). **Settings → App passwords** creates such a key.

The account id is the user id. Each MailOS mailbox appears as a top-level JMAP Mailbox with system children (`inbox`, `drafts`, `sent`, `archive`, `junk`, `trash`) and one child per user folder; a message belongs to exactly one of them. Supported methods: `Mailbox/get|query|set` (folders only), `Thread/get`, `Email/get|query|set|import`, `SearchSnippet/get`, `Identity/get`, `EmailSubmission/set`, and `Core/echo`. `Email/copy` and `Email/parse` are not implemented. `*/changes` return `cannotCalculateChanges`, so clients re-query on a state change; `/jmap/eventsource` pushes state changes by polling. `Email/set` creates drafts, updates `$seen` and `$flagged`, moves between mailboxes, and destroys (to Trash first, then permanently). In a shared inbox, moving and destroying need full access, except for your own drafts. `EmailSubmission/set` sends a draft and reports it destroyed, since the sent copy is a new message. Blob download and upload follow the Session's `downloadUrl` and `uploadUrl`.

`Email/import` takes a `message/rfc822` blob that was uploaded first and stores it as a draft, which is how clients that compose MIME themselves send: upload, import, then `EmailSubmission/set`. Each entry takes `blobId`, `mailboxIds`, and optionally `keywords` and `receivedAt`. **The target must be exactly one Drafts mailbox** — importing into Inbox or a folder is rejected with `invalidProperties` on `mailboxIds`, because delivered mail belongs to the inbound pipeline that does threading and spam scoring. `$seen` and `$flagged` are stored, `$draft` is implied, and other keywords are ignored. `receivedAt` sets the message date, falling back to the `Date` header and then to now. The uploaded bytes are kept verbatim, so downloading the new message's `blobId` returns exactly what was uploaded rather than a reconstruction, and the `Message-ID` header is stored so the client can find its own draft again. Per-message failures come back in `notCreated` as `blobNotFound`, `invalidEmail`, `invalidProperties`, `forbidden` (the `From` address is not one the key may send from) or `tooLarge`.

`Email/query` supports the `header` filter: `["Message-ID", "<id@example.com>"]` matches messages with that value, and `["Message-ID"]` matches any message that has the header. `Message-ID`, `In-Reply-To` and `References` are answered from stored columns; Message-IDs compare with or without angle brackets, and header names are case-insensitive. Any other header name returns an `unsupportedFilter` error rather than silently matching everything.

## Password reset, passkeys and two-factor authentication

`POST /api/auth/password-reset/request` with `{ email }` always answers `200 { ok: true }`; when the account exists, has a password and has a recovery email, a single-use link valid for 30 minutes is mailed there. A passkey-only account never regains a password through email. `POST /api/auth/password-reset/confirm` with `{ token, password }` sets the password and signs the account out everywhere.

Passkeys are discoverable WebAuthn credentials. `POST /api/auth/passkey/options` starts a passwordless sign-in and `POST /api/auth/passkey/verify` completes it. Adding a passkey requires a step-up grant and is available under `/api/settings/passkeys/*`. `POST /api/settings/passkeys/check/options` starts a check of an enrolled passkey for the signed-in account, and `POST /api/settings/passkeys/check/verify` returns `{ ok: true, passkeyId }` for the credential the browser presented; a check records last use but grants no security change.

When a second step is required after a password sign-in, `POST /api/auth/login` returns `{ ok: true, mfaRequired: true, challengeToken, methods }` instead of a session. `methods` names the available passkey, authenticator (`totp`) and authenticator-recovery (`recovery`) options. Finish with a passkey through `/api/auth/passkey/mfa/options` and `/api/auth/passkey/mfa/verify`, or with a code through `POST /api/auth/mfa/verify`. Challenges expire after 5 minutes.

Passkeys satisfy the second step by themselves. Authentication recovery codes belong to the authenticator-app flow; they cannot replace passkeys. When every passkey is lost, an administrator can issue a one-time passkey enrolment link from the account page. For a sole administrator, run `npm run auth:recovery-link -- admin@example.com https://mail.example.com` on the server and send the printed 30-minute link through a trusted channel. With `DATABASE_URL` set it writes the grant directly; without it, the command prints the `wrangler d1 execute DB --remote …` statements to run against the default D1 database.

Sensitive changes (`passkey.add`, `passkey.remove`, `password.set`, `password.remove`, `mfa.enroll`, `mfa.disable`, `mfa.codes`, `second_factor.toggle`, and the administrator actions) require fresh identity verification. The web client obtains a short-lived step-up grant from `POST /api/auth/step-up` (password plus code where required) or `/api/auth/step-up/options` + `/api/auth/step-up/verify` (passkey). Grants are single-use, bound to the session, action, actor and target account, and become invalid when either account's security configuration changes. The authenticator-management and administrator recovery-link endpoints also accept direct password verification, with an authenticator code or recovery code when required.

Turning the authenticator app off (`POST /api/settings/mfa/disable`) leaves the second-step requirement as the account had it: a passkey can take over as the second step, but an account that never required one does not start requiring it. Removing the password (`DELETE /api/settings/password`) and removing the authenticator app are separate changes, so a client that moves an account to passkey-only confirms each one on its own.

Adding a password to a passkey-only account (`POST /api/settings/password`) accepts `{ newPassword, stepUpToken, requireSecondFactor? }`. A single `password.set` grant authorizes saving the password and its selected second-step policy together; omitting `requireSecondFactor` preserves the current policy. The web client asks for this choice after verification but before saving. Choosing to keep only passkeys saves nothing.

Removing the last passkey (`DELETE /api/settings/passkeys/:id`) is allowed when a password remains. If no authenticator app is enabled, the removal atomically turns off the second-step requirement; the web confirmation warns about this change. An enabled authenticator keeps the requirement unchanged. Passkey-only accounts cannot remove their last passkey (`last_method`).

## Reading and searching

`GET /api/v1/messages` (API key, `read` scope) returns `{ messages }`, newest first, from the mailboxes the key includes. `mailboxId` keeps one mailbox, `direction` is `inbound` or `outbound`, and `limit` is 1 to 100 (default 50).

`GET /api/messages?q=...` (session) and `GET /api/v1/messages?q=...` (API key, `read` scope) accept the same query grammar, backed by an FTS5 index over subject, sender, recipients and body:

| Syntax | Meaning |
|---|---|
| `invoice` | prefix match anywhere (`inv` finds "invoice") |
| `"private window"` | exact phrase |
| `-word` | exclude |
| `from:maya`, `to:sam`, `subject:report` | restrict a term to one field (`to:` covers Cc) |
| `has:attachment` | at least one non-inline attachment |
| `is:unread`, `is:read`, `is:starred` | flags |
| `after:2026-09-01`, `before:2026-09-30` | date bounds (UTC, `before` exclusive) |
| `in:all` | in `GET /api/messages`: every folder except drafts, spam and trash, whatever folder the request names |

Terms combine with AND. The last part of a word may be incomplete, also in an address (`maya@exam`), and a query can consist of exclusions only (`-newsletter`). Admins can check or rebuild the index with `GET` / `POST /api/admin/search-index`; triggers keep it current, so a rebuild is only needed after restoring a backup made before the index existed.

## Importing and exporting

`POST /api/import/messages` (session, multipart form: `mailboxId`, `destination`, `files`) takes `.eml` and `.mbox` files. One request can hold 25 MB, and 5,000 messages with `background=1` or 100 without. A larger request answers `413` and a file of another type `400`; in both cases nothing is imported. The page **Settings → Import** stays within these limits itself: it reads an `.mbox` file of any size in the browser and uploads it in small parts, and sends `.eml` files in batches. A single message can be up to 24 MB there.

`GET /api/contacts/book/export` returns the contact list as CSV, or as an Excel file with `?format=xlsx`.

## Domain routing rules

A domain rule can match the sender, the recipient or the subject. It runs before the message is read, so it cannot match the message text. Older rules on the text stay in the list, never match, and can be changed or deleted.

## Webhooks

The owner (primary administrator) adds endpoints in **Admin → Webhooks**. An endpoint receives the events of every login on the installation: `message.inbound` (mail received, except spam and mail that went straight to Trash), `message.outbound` (mail sent) and `message.failed`. Each delivery is a `POST` with `{ type, data }`; `X-Email-Platform-Signature` is the HMAC-SHA256 (hex) of the raw body with the signing secret, and `X-Email-Platform-Delivery` is a unique ID. The URL must be a public HTTPS address. An answer other than `2xx` within 10 seconds is retried after 1, 2, 4, 8… minutes (at most an hour apart) up to the endpoint's maximum number of attempts.

## Activity

**Admin → Activity** (owner only) lists what MailOS recorded: sign-ins and sign-outs, account security changes, sent email, and email that was opened, moved or deleted. `GET /api/activity?show=` (session) returns the same as `{ activities }`: `sign-ins` (default), `security`, `sent`, `mail` or `all`, with `limit` from 1 to 200 (default 100). Calls made by AI apps through MCP are not in this list; they are written to the server log.

## Real-time updates

MailOS uses a Durable Object WebSocket hub to notify connected users after an inbound message is stored. Mailbox owners, the domain administrator, and delegated users receive events for mailboxes they can access.

The `REALTIME` binding and its migration are declared in `wrangler.jsonc`. When a WebSocket is temporarily unavailable, the app retries the connection and uses a slower refresh until it recovers.
