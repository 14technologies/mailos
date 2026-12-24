# MailOS user guide

For everyone who reads and writes email in MailOS. Setting up MailOS for a company is in the [admin handbook](handbook.md).

## Start here

### Sign in

1. Open your MailOS address, usually `https://mail.yourcompany.com`. Your admin gives you the address, your email address and a first password.
2. Type your email address and password, then sign in.
3. Open **Settings → Security**. Change the first password, or add a passkey, so you sign in with your fingerprint, face or device PIN. If you use the Android app, keep a password too: passkeys may not work in it.
4. Open **Settings → Account** and save a **Recovery email**, a private address you can always open. **Forgot password?** sends its link there.

Forgot your password? Use **Forgot password?** on the sign-in page. It works only if you saved a recovery email; otherwise ask your admin to set a new password.

### Find your way around

![The inbox on a computer: apps on the left, folders beside them, and the list of emails](screenshots/guide/inbox.png)

**On a computer** the black bar on the left holds the apps: Mail, Calendar, Contacts, Campaigns and Drive. Help, Admin (only for admins) and Settings are at the bottom. The column beside it shows the folders or pages of the app you are in. The button at its top makes it narrow. Your profile picture at the top right switches between inboxes and accounts, and signs you out.

![The inbox, an open email, campaigns and the calendar on a phone](screenshots/guide/phone.png)

**On a phone** the bar at the bottom holds the same apps. The tabs above the list switch between Inbox, Starred, Sent, Drafts and Snoozed. The menu button at the top left has the other folders, Settings and Help. **Back**, or a swipe from the left edge, returns to the screen before.

### Put MailOS on your phone and computer

| Device | How |
|---|---|
| iPhone, iPad | Open your MailOS address in Safari → Share → **Add to Home Screen** (iOS 16.4 or later) |
| Android 8 or later | Install the [Android app](https://14technologies.github.io/mailos/#apps), type your MailOS address and press **Open inbox** |
| Windows, Mac, Linux | Install the [computer app](https://14technologies.github.io/mailos/#apps) and enter your MailOS address |

To be told about new email:

- **iPhone Home Screen app, or a browser:** turn on **Settings → Inbox → Notifications → Notifications on this device**. You also get calendar reminders, even when MailOS is closed.
- **Android app:** allow notifications when Android asks. When the app is closed, new email can take up to about 15 minutes to show.
- **Computer app:** keep it running; closing the window leaves it in the tray. After **Quit** there are no notifications.

## Read and sort email

- **Open** an email with a click. The whole conversation is on one screen, with the newest message open.
- **Star** what matters. **Starred** in the folder column shows them all.
- **Archive** takes an email out of the inbox and keeps it. On a phone, swipe a row to the left to archive and to the right to mark it read or unread.
- **Snooze** hides an email until **Later today**, **Tomorrow**, **Next week** or a time you pick. It then comes back to the inbox by itself.
- **Several at once:** tick the boxes on a computer, or press and hold on a phone.
- **Pictures** in emails stay hidden until you allow them, because loading them tells the sender that you opened the email. Change this under **Settings → Inbox → Remote content**.

### Folders and rules

Press **+** beside **Folders**, give the folder a name and a color, then drag emails onto it. An email is in one folder at a time.

A rule sorts new email for you. **Settings → Rules & Routing → New rule**: choose what to look at (sender, title or content), what it must contain, and where the email goes: a folder, Spam, Trash, or **Forward to an address…**. Forwarding works for rules on sender or title, not on content. Your admin must first confirm the forwarding address in Cloudflare.

### Search

Press `/` and type. MailOS searches the folder you are in; press **Search all mail** to look everywhere except drafts, spam and trash.

| Type | To find |
|---|---|
| `from:maya` | email from Maya |
| `to:sales@` | email to an address |
| `subject:invoice` | a word in the subject |
| `has:attachment` | email with files |
| `is:unread`, `is:starred` | unread or starred email |
| `after:2026-12-01`, `before:2027-01-01` | a period |
| `"exact words"` | exactly these words |
| `-newsletter` | leave a word out |

## Write email

![Writing an email](screenshots/guide/compose.png)

1. Press **Compose**.
2. Fill in **To** and **Subject**, and write. Drafts save by themselves.
3. Press **Send**. For a few seconds you can still press **Undo**. Set how long under **Settings → Inbox → Compose**.

| You want to | Do this |
|---|---|
| Attach a file | Press the paperclip. Up to 10 files and 25 MB together, unless your admin set a lower limit. If your company sends through Cloudflare, files over 3 MB go as a download link that works for 30 days. |
| Send later | Press the arrow beside **Send** and pick a time. The email waits in **Scheduled**, where you can change or cancel it. |
| Be reminded if nobody answers | Press the bell, **Remind me if no reply**, and choose 1 day, 3 days or 1 week. |
| Know if it was opened | Press the eye. Treat the answer as a hint: some mail apps hide it or report it wrongly. |
| Add a button | Press the button icon and choose the link, color and shape. |
| Paste your own design | Switch from **Normal** to **HTML**. |

If your company has used its emails for the day, MailOS tells you, and your email goes out just after midnight UTC. It waits in **Scheduled**.

### Reply

![A reply, with the message being answered in view](screenshots/guide/reply.png)

Press **Reply**, **Reply all** or **Forward** under the message. The message you are answering stays in view above your text; **Show all** opens it in full.

### Let AI help

Your company needs MailOS Pro or Team for this. Your admin can turn it off.

![An AI summary above a conversation](screenshots/guide/ai-summary.png)

- **Summarize** tells you what a conversation is about and what is waiting on you.
- **Suggest replies** offers up to three answers. Click one to open it as a reply.
- **Write with AI** writes a reply from one line, in the tone you choose.

Nothing is sent until you press **Send**. Read the text first: AI can be wrong.

### Your signature

**Settings → Account → Email signature.** Each inbox has its own. Use plain text, or paste the HTML of a designed signature and check it in the preview.

## Shared inboxes

Several people can work in one address, such as `sales@yourcompany.com` (MailOS Team). Choose it from your profile picture. **Sent by** under an answer shows who wrote it. Your admin decides what you can do in it:

- **Can read**: open and read the email.
- **Can read and send**: also write and answer.
- **Full access**: also move and delete email, and change settings.

## Calendar and bookings

![The calendar in week view](screenshots/guide/calendar.png)

- **New event** opens the form. Set the time, whether it repeats, a reminder, the place and the guests.
- Guests get an email invitation with a calendar file. They get another email when you change or delete the event.
- Drag an event to move it. Pull its lower edge to make it longer.

**Let people book a time with you.** Open **Bookings → New event**, choose the length, days and hours, and press **Copy link**. Anyone with the link picks a free time from the next 60 days, shown in their own time zone. You both get an email.

![Your booking events with their links](screenshots/guide/booking.png)

## Contacts and campaigns

![The list of contacts](screenshots/guide/contacts.png)

**Contacts** keeps the people you save, with labels, lists and notes. **Import** reads an Excel or CSV file with column names in the first row. **Export to CSV** and **Export to Excel** save the people you see.

A **campaign** sends each person on a list their own personal email:

![A new campaign](screenshots/guide/campaign-new.png)

1. **Campaigns → New campaign**. Upload an Excel or CSV file, or choose a contact list.
2. Check that MailOS found the email and name columns.
3. Write the message. Click a column name to add it, for example `Hello {{First name}},`. With Pro or Team, **Write it with AI** makes the first draft.
4. Choose the speed: **Gentle** (50 a day), **Balanced** (150), **Fast** (400) or **Custom**.
5. Press **Save and send me a test**, read the test, then press **Start sending**.

You can pause, resume or cancel at any time, and edit a draft or a paused campaign. Everyone who unsubscribes is left out of all later campaigns. Write only to people who expect to hear from you.

## Drive

![Folders and files in Drive](screenshots/guide/drive.png)

Press **New** to add a folder or upload files. Open **Share** on a file:

- **Add a teammate by email** gives access to someone with an account on your MailOS.
- **Create link** makes a link that anyone can open. **Turn off link** ends it.

Files stay in Trash for 30 days before they are deleted for good.

## Bring in your old email

Open **Settings → Import** and choose where the email comes from:

| Source | What you need |
|---|---|
| Gmail | A Google Takeout file: at [takeout.google.com](https://takeout.google.com) choose only **Mail**, then pick the `.zip` here. Gmail labels can become folders. |
| Outlook, Yahoo or another provider | **IMAP**: the server name, your username and an app password from that provider. |
| A backup | `.eml` or `.mbox` files. |

Keep the tab open while files upload. An IMAP import runs on the server, so you can close the page. Messages you already have are skipped.

## Use another mail app

**Settings → App passwords** makes a password for one app only. MailOS shows it once. The Gmail phone app, Outlook, Apple Mail and Thunderbird also need the MailOS bridge, a small extra server your admin can set up. The same page shows the ports to type in; ask your admin for the server name.

## Connect Claude or ChatGPT

![The address to paste into Claude or ChatGPT](screenshots/guide/ai-apps.png)

1. Open **Settings → API keys** and press **Copy address**.
2. In Claude: Settings → Connectors → Add custom connector, then paste the address. In ChatGPT (plans with Developer mode, on the web): Settings → Apps → Advanced settings → Developer mode → Create app.
3. Sign in to MailOS and choose what the AI may do, and in which mailboxes.

**Every permission is ticked to start with, including sending email without asking you.** Untick what you do not want. To disconnect, press **Revoke** beside the app in **Settings → API keys**.

## Make it yours

![The inbox settings, with theme and accent color](screenshots/guide/settings.png)

- **Theme and color:** Settings → Inbox → Appearance. They are saved in that browser.
- **Language and time zone:** Settings → Account → General. There are 33 languages.
- **Reading layout and conversations:** Settings → Inbox.
- **Automatic reply:** Settings → Inbox → Automatic response.
- **Another account:** profile picture → **Add another account**, up to 5 in one browser.

### Keyboard shortcuts

Press `?` to see them all. `/` starts a search, and `Ctrl+K` (`⌘K` on a Mac) jumps to any screen.

## When something is wrong

| Problem | Try this |
|---|---|
| An email did not arrive | Look in **Spam** and with **Search all mail**. Then ask the sender for the exact address they used. |
| An email came back | Check the address for a typing mistake. The returned message says why. |
| An email is still in **Scheduled** | It has a later time, or today's sending limit is reached. |
| No notifications | In a browser or on an iPhone, turn on **Notifications on this device** (on an iPhone, add MailOS to the Home Screen first). In the Android app, allow notifications for MailOS in the phone's settings. The computer app must be running. |
| Pictures are missing in an email | Press the button above the message to load them. |
| Your email lands in other people's spam | Tell your admin. The domain's SPF, DKIM and DMARC may need attention. |
| You signed in on a lost phone | Change your password under **Settings → Security**. This signs out every other device. |
