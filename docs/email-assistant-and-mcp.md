# Email assistant and MCP

Configure the AI provider in **Admin → Agent**. MailOS supports Cloudflare Workers AI and OpenAI-compatible providers. You can configure multiple models, then choose a model for each mailbox in the assistant's **Settings** view. With MailOS Pro or Team the assistant is on by default and uses Cloudflare Workers AI unless you choose another provider; an admin can turn it off in **Admin → Agent**. The Free plan does not include it. The assistant works within the selected mailbox. Mailbox managers can set writing instructions, a draft reviewer, and a daily auto-draft limit. Automatic reply drafts are off until enabled for that mailbox, and a person must review a draft before sending it. **Admin → Agent → View Usage** shows AI request totals, estimated spend, daily usage, and a paginated activity log.

The `list_emails` tool uses cursor pagination: omit `cursor` or set it to `null` for the first page, then pass the exact `nextCursor` returned by the previous page for the same mailbox and folder. A `null` `nextCursor` means there are no more pages. Cursors are message IDs, not page numbers or offsets; an invalid or inaccessible cursor returns retry guidance rather than restarting pagination silently.

You can follow up on an assistant draft in chat. The assistant can revise its body, subject, sender, recipients, and send time, copy an attachment from an email in the selected mailbox, or remove a draft attachment. It reads the latest draft revision before editing. A requested send time does not queue delivery on its own: the assistant creates a review link, and the user confirms the exact draft and time in MailOS. The composer can also edit an assistant draft, add local files, and request the same review. Apply the latest database migration before using scheduled assistant drafts.

While the assistant is responding, you can enter more messages. They appear in a queue above the prompt and run in order after the current response. You can edit or remove a queued message, or choose **Steer** to stop the current response and send that queued message next. Switching chats or closing the assistant clears the local queue.

## MCP reference

| | |
|---|---|
| **Endpoint** | `https://<your-mailos-origin>/mcp` (for example `https://mail.yourcompany.com/mcp`). Streamable HTTP; `POST`, `GET` and `DELETE`. |
| **Sign-in** | OAuth 2.1 with PKCE (S256), or a Bearer key. Without a valid credential the endpoint answers `401` with a `WWW-Authenticate` header that points to `/.well-known/oauth-protected-resource`. |
| **OAuth discovery** | `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server` |
| **OAuth endpoints** | authorize `/oauth/authorize`, token `/api/oauth/token`, dynamic client registration `/api/oauth/register`; client metadata documents are also accepted. Authorization codes last 10 minutes and are single use. |
| **Bearer key** | `Authorization: Bearer ep_…`, created in **Settings → API keys** with **Allow MCP access** |
| **Scopes** | `mcp:read`, `mcp:draft`, `mcp:organize`, `mcp:request-send`, `mcp:calendar-read`, `mcp:calendar-write`, `mcp:send`, `mcp:campaigns` |

The OAuth sign-in returns a normal MCP key named "<app> (connected app)", limited to the mailboxes and scopes chosen on the Allow access screen.

### Tools by scope

| Scope | Tools |
| --- | --- |
| `mcp:read` | `list_mailboxes`, `list_emails`, `get_email`, `get_thread`, `search_emails`, `get_scheduled_send` |
| `mcp:draft` | `draft_email`, `draft_reply`, `update_draft`, `discard_draft`, `cancel_scheduled_send` |
| `mcp:organize` | `mark_email_read`, `move_email`, `move_emails` |
| `mcp:request-send` | `request_send`, `get_send_request` |
| `mcp:calendar-read` | `get_calendars`, `get_schedule`, `search_events`, `get_event`, `find_free_time` |
| `mcp:calendar-write` | `create_event`, `update_events`, `delete_events` |
| `mcp:send` | `send_email`, `send_draft`, `reschedule_send` |
| `mcp:campaigns` | `list_campaigns`, `get_campaign`, `create_campaign`, `send_campaign_test`, `control_campaign` |
| Admin keys (Admin → API keys) | `manage_domains`, `manage_accounts`, `manage_mailboxes`, `manage_storage` |

A key is offered only the tools its permissions allow, so the AI app sees nothing it cannot use. Calendar tools appear only for users who have the calendar turned on. Mail tools take a `mailboxId` from `list_mailboxes`; a key without `mcp:read` cannot call it, so its mailbox IDs are written in the instructions you copy after creating the key, and under **Settings → API keys → Mailbox IDs**.

## Connect Claude, ChatGPT or another AI app (no key)

Copy the address from **Settings → API keys → Use MailOS from Claude, ChatGPT or another AI app** (it is `https://<your-mailos-origin>/mcp`) and add it to the AI app:

- **Claude** (Free plan included, which allows one custom connector): Settings → Connectors → Add custom connector → paste the address → Connect.
- **ChatGPT** (plans with Developer mode, on the web): Settings → Apps → Advanced settings → turn on Developer mode → Create app → paste the address.
- **Claude Desktop, Cursor, VS Code and other MCP apps**: add a remote MCP server with the address.

The AI app opens MailOS's **Allow access** screen. Sign in, untick any permission or mailbox the AI should not have, and select **Allow**. MailOS signs the app in with OAuth 2.1 (PKCE, dynamic client registration and client metadata documents are supported), and the connection appears under **Settings → API keys** as "<app> (connected app)", where **Revoke** disconnects it.

Permissions:

| Permission | Tools |
| --- | --- |
| Read mail | list, search and read messages and threads, list mailboxes, see scheduled sends |
| Manage drafts | write, edit and discard drafts; cancel a scheduled send |
| Organize mail | mark read, move |
| Request send review | `request_send`: you confirm each send in MailOS |
| Read / manage calendar | events and free time; new events are saved at once, changes and deletions wait until you approve them in MailOS |
| **Send and schedule without asking** | `send_email`, `send_draft` (now or at a time), `reschedule_send` |
| **Bulk campaigns** | `list_campaigns`, `get_campaign`, `create_campaign` (with `{{name}}` placeholders, daily limit, sending window), `send_campaign_test`, `control_campaign` (start, pause, resume, cancel) |

**What is ticked when you connect.** Sending without asking and bulk campaigns are ticked from the start, on the Allow access screen and when you create a key, and so are the permissions the AI app asked for (all of them, when it asked for none in particular). The last two give the AI full control: it can send from your address straight away, without asking you. The screen shows a warning while either is ticked. **Untick anything the AI should not do before you select Allow.** To change it later, disconnect the app and connect it again.

Sender checks, daily limits, sending windows and unsubscribe links apply exactly as in MailOS. Changing or cancelling a scheduled email needs permission to send from that mailbox.

Every tool call writes one line to the server log (on Cloudflare: the logs of your Worker in the Cloudflare dashboard; self-hosted: the output of the MailOS process). It holds the tool, the person, the key and the IDs of the mailbox, message or draft, never subjects, text or addresses. These lines are not in **Admin → Activity**; email that is sent is listed there like any other sent email.

## Connect with a key

To connect an external AI client, create a key in **Settings → API keys** and enable **Allow MCP access**. Choose the permitted mailboxes and mail tools. After creation, copy the key or the ready-made AI agent instructions; the key is shown only once. Connect the client to `https://<your-mailos-origin>/mcp` using Streamable HTTP and `Authorization: Bearer <key>`. Mail MCP access is limited to the selected mailboxes and the key owner's current permissions. An alias shares its parent mailbox, so selecting that mailbox also includes mail delivered to its aliases. Every permission is ticked to start with, as on the Allow access screen, so a key can send without asking unless you untick **Send and schedule without asking** and **Bulk campaigns**. The `request_send` tool is different: it creates a review request, and that email goes out only after you confirm it in MailOS. MCP mail tools do not require an AI provider.

MCP clients can use `update_draft` for the same draft fields and attachments, then `request_send` to create a human review for immediate or scheduled delivery. Attachment additions copy an existing file from an email in the key's permitted mailbox; local files are added through the composer.

Calendar access uses separate **Read calendar** and **Manage calendar** MCP permissions. The personal calendar exposes `get_calendars`, `get_schedule`, `search_events`, `get_event`, `find_free_time`, `create_event`, `update_events`, and `delete_events`. Calendar-only keys need no mailbox selection. New events are saved immediately. Changes and deletions are only proposed: the tool returns a `reviewUrl`, and nothing happens until the signed-in person opens it and approves the change in MailOS. The link works for 15 minutes. Event updates and deletes use series IDs and affect the entire recurring series; these tools record attendees but do not send invitations or cancellations. Supply absolute ISO 8601 times with offsets. Schedule and availability ranges are limited to 90 days.

For management tools, create a separate MCP key in **Admin → API keys**. Its selected domain, account, and mailbox management permissions do not grant access to mail content. This page also provides copyable AI agent instructions after key creation.

## Connect through mcp.14technologies.com (MailOS Pro and Team)

Instead of pasting your own server address, customers with an active MailOS Pro or Team license can add one address to Claude, ChatGPT or another AI app:

```
https://mcp.14technologies.com/mcp
```

1. Add it as a custom connector (the same steps as above, with this address).
2. The AI app opens a 14 Technologies page. Enter your own MailOS address (for example `mail.yourcompany.com`) or your work email.
3. You are sent to **your** MailOS to sign in and choose the permissions on the Allow access screen, then back to the AI app.

How it works and what it keeps:

- The gateway passes the AI app's requests to your MailOS with the access key you granted there. The key is stored encrypted; mail and calendar content is not stored or logged.
- The connection shows under **Settings → API keys** as "MailOS AI connector (14 Technologies) (connected app)". **Revoke** there disconnects it at once.
- It only talks to a MailOS that serves its own sign-in and MCP endpoints from the same HTTPS address, and only to ports 443 on public names.
- Your MailOS proves its license by showing the 14technologies.com license server's signed reply at `/api/license/proof`; the gateway checks the signature, that it is for that exact site, and that it has not expired. A license that lapses stops working through the gateway within a day, but your own address (`https://<your-mailos-origin>/mcp`) always keeps working.
- **After updating MailOS:** if **Admin → Licenses** asks for your license key, enter it once and select **Check license**, so your MailOS saves the signed reply. After that it is refreshed every day. Servers without it are told to connect with their own address.

Running your own gateway: see [gateway/README.md](../gateway/README.md).
