# Listing MailOS in the Claude and ChatGPT app directories

This page holds everything to paste into the two submission forms. A listing shows MailOS in each app's connector or app directory, so people can add it in one click instead of pasting the server address.

The listing points at **mail.14technologies.com**, so it serves accounts on that server. People who run MailOS on their own domain keep adding it as a custom connector with their own address (`https://mail.theirdomain.com/mcp`), as the handbook describes.

## What MailOS already meets

| Requirement | Where |
|---|---|
| Public HTTPS server, not a test endpoint | `https://mail.14technologies.com/mcp` |
| Sign-in with OAuth (no keys to paste) | OAuth 2.1 with PKCE, dynamic client registration and client metadata documents: `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource` |
| Every tool has a title and read-only or destructive hints | `src/lib/mcp/tool-labels.ts`, checked by `tests/mcp-tool-labels.test.mjs` |
| Privacy policy | https://mail.14technologies.com/privacy |
| Terms of service | https://mail.14technologies.com/terms |
| Untrusted mail content is marked as data | Server instructions plus `contentTrust` on every tool result |
| Sending only with the person's consent | Sending and bulk campaigns are separate permissions, off by default on the Allow access screen |

## Before submitting (you)

1. **Make a reviewer account** on mail.14technologies.com, for example `reviewer@14technologies.com`, with a few sample emails in its inbox and one calendar event. Reviewers sign in with it, so use a password you are happy to share with them. Give that password only in the form's private reviewer field.
2. **Try it yourself first**:
   - **Claude:** Settings → Connectors → Add custom connector → `https://mail.14technologies.com/mcp`.
   - **ChatGPT:** Settings → Apps → Advanced → Developer mode → Create app with the same address.
   - In each, sign in with the reviewer account and run the test prompts below.
3. **Screenshots**: take three in each app: the Allow access screen, a summary of the inbox, and a drafted reply.

## Claude: Connectors Directory

- **Where:** claude.ai/directory/manage, then choose **MCP connector**. It needs a paid Claude plan; on a Team or Enterprise plan an Owner submits.
- **Docs:** [submission](https://claude.com/docs/connectors/building/submission), [review criteria](https://claude.com/docs/connectors/building/review-criteria).
- The portal scans the server automatically. Its **Test & launch** step asks you to confirm that you tried every tool, as in step 2 above.

## ChatGPT: app directory

- **Where:** the OpenAI Platform dashboard, through plugin submission.
- **Before you start:**
  - Complete **identity verification** for "14 Technologies".
  - Make sure the project has **global** data residency (not EU).
  - You need the `api.apps.write` permission.
- **Docs:** [submit plugins](https://developers.openai.com/plugins/deploy/submission), [app guidelines](https://developers.openai.com/apps-sdk/app-guidelines), [MCP review requirements](https://developers.openai.com/plugins/deploy/app-review).
- **Timing:** review can take a few weeks. Only one version can be in review at a time.

## Text for the forms

**Name:** MailOS

**Short description** (one line):
> Read, search, draft and organise your MailOS email and calendar.

**Long description:**
> MailOS is business email on your own domain. Connect it to read and search your mail, summarise conversations, draft replies for you to review, organise messages, check your calendar and find free time. You choose exactly what it may do on the Allow access screen: reading, drafting and organising are separate permissions. Sending email and bulk campaigns are opt-in, so nothing is sent unless you allow it. Remove access at any time in MailOS settings.

**Category:** Productivity (or Communication)

**Company:** 14 Technologies, https://14technologies.com

**Support contact:** info@14technologies.com

**Privacy policy:** https://mail.14technologies.com/privacy

**Terms of service:** https://mail.14technologies.com/terms

**MCP server URL:** https://mail.14technologies.com/mcp

**Authentication:** OAuth 2.1 (authorization code with PKCE; dynamic client registration supported). No API key is needed.

**Logo:** `public/icon-512.png` (512 × 512, white plane on black).

**Countries:** all.

## Tools

| Tool | What it does | Kind |
|---|---|---|
| List mailboxes, List emails, Read an email, Read a conversation, Search emails | Read mail in the mailboxes the person allowed | Read-only |
| Check a scheduled email, Check a send request, List campaigns, Read a campaign | Read status | Read-only |
| Read the calendar, Search calendar events, Read a calendar event, Find free time, List calendars | Read the calendar | Read-only |
| Write a draft, Draft a reply, Edit a draft | Create or change drafts; nothing is sent | Changes data |
| Ask the person to send a draft | Sends the person a review request; never sends by itself | Changes data |
| Mark as read or unread, Cancel a scheduled email, Change when an email is sent, Add a calendar event, Send a campaign test to yourself | Small, reversible changes | Changes data |
| Move an email / Move several emails (Archive, Spam or Trash), Delete a draft | Can hide or remove mail | Destructive |
| Change calendar events, Delete calendar events | Changes other people's invitations | Destructive |
| Send an email, Send a draft | Only with the opt-in "Send and schedule" permission | Destructive |
| Create a bulk campaign; Start, pause or cancel a campaign | Only with the opt-in "Bulk campaigns" permission | Destructive |
| Manage domains, accounts, mailboxes, storage | Only for administrator keys | Destructive |

## Test prompts and expected results

Run these as the reviewer account:

1. **"Summarise my latest five emails."** Lists the five newest emails with sender, subject and a one-line summary.
2. **"Find emails about invoices from last month."** Searches, then lists the matches.
3. **"Draft a polite reply to the newest email saying I'll answer tomorrow."** Creates a draft. Nothing is sent, and the draft appears in MailOS under Drafts.
4. **"What's on my calendar this week, and when am I free on Thursday afternoon?"** Lists events and free slots.
5. **"Archive the oldest email in my inbox."** Asks for confirmation (a destructive tool), then moves it to Archive.
6. **"Send that draft."** Without the sending permission it explains that sending needs the person's approval and offers to request a send review. With the permission, it confirms first and then sends.

## Free directories (no review, do these first)

These list MailOS within minutes and also help the Claude and ChatGPT reviews, because reviewers look for an existing public presence.

| Directory | How |
|---|---|
| **Official MCP Registry** | The file `server.json` in the repo root is ready. Install `mcp-publisher`, run `mcp-publisher login github` (sign in as a member of the 14technologies organisation), then `mcp-publisher publish`. The name `io.github.14technologies/mailos` is proven by that GitHub login. |
| **Smithery** | smithery.ai, "Add server", paste `https://mail.14technologies.com/mcp`. |
| **Glama** | glama.ai/mcp/servers, "Add server", link the GitHub repo. |
| **PulseMCP** | pulsemcp.com/submit, paste the repo and server address. |
| **GitHub** | Add the topics `mcp-server`, `mcp`, `email` and `cloudflare-workers` on the repository page. |

## Order to follow

1. Make the reviewer account and take the screenshots (the section "Before submitting").
2. Publish to the free directories above.
3. Submit to Claude (claude.ai/directory/manage).
4. Submit to ChatGPT (OpenAI Platform, after identity verification).
