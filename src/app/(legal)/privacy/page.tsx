import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy policy · MailOS", description: "What MailOS stores, who processes it, and how AI apps you connect can use your mail." };

export default function PrivacyPage() {
	return (
		<article>
			<h1>Privacy policy</h1>
			<p className="text-sm text-muted-foreground">Last updated 16 December 2026</p>
			<p>This policy covers MailOS at mail.14technologies.com and the MailOS apps for Windows, Mac, Linux, Android and iPhone, run by 14 Technologies. If your organisation runs MailOS on its own servers, that organisation controls your data and its own policy applies.</p>

			<h2>What we store</h2>
			<ul>
				<li><strong>Your account:</strong> name, email address, a hashed password, settings, and the devices you are signed in on.</li>
				<li><strong>Your mail:</strong> emails you send and receive, drafts, attachments, contacts, calendar events and files, so MailOS can show, search and send them.</li>
				<li><strong>Security records:</strong> sign-ins, sessions, connected apps and keys, and a log of actions taken by connected AI apps, so you can review and revoke access.</li>
			</ul>
			<p>We do not sell your data, show ads, or use your mail to train AI models.</p>

			<h2>Who processes it</h2>
			<ul>
				<li><strong>Cloudflare</strong> hosts MailOS and stores its database and files.</li>
				<li><strong>Resend, Mailjet, Brevo, SMTP2GO, Mailtrap, Mailgun and Maileroo</strong> deliver the emails you send. Each is used only when an administrator has added it, and only once the services before it have reached their daily limit.</li>
				<li><strong>Google Firebase Cloud Messaging and Apple Push Notification service</strong> deliver new-mail notifications to your phone. A notification can include the sender, subject and a short preview, unless you turn previews off.</li>
				<li><strong>Gravatar</strong> may be asked for a contact&apos;s public picture using a hash of their email address.</li>
				<li><strong>AI features</strong> (the email assistant, summaries and smart replies) run on Cloudflare Workers AI, or on the AI provider your administrator chooses. They receive only the mail needed for the task you asked for.</li>
			</ul>

			<h2>AI apps you connect (Claude, ChatGPT and others)</h2>
			<p>You can connect an AI app to MailOS. When you do, MailOS shows an Allow access screen listing the mailboxes and permissions the app asks for, such as reading mail, writing drafts, organising mail, sending, or running bulk campaigns. Nothing is shared until you allow it.</p>
			<ul>
				<li>The AI app receives only what its tools return while you use it: for example the emails it lists, reads or searches for you.</li>
				<li>Sending and bulk campaigns are separate permissions that are off unless you turn them on. Without them, the app can only write drafts for you to review.</li>
				<li>That AI app&apos;s own privacy policy covers what it does with the data it receives.</li>
				<li>You can see and remove connected apps at any time in Settings. Removing one stops its access at once.</li>
				<li><strong>The 14 Technologies connector (mcp.14technologies.com).</strong> If you connect an AI app through this single address instead of your own MailOS address, its requests pass through a 14 Technologies service on Cloudflare on their way to your MailOS. That service keeps an encrypted copy of the access key you granted and the address of your MailOS so the connection keeps working. It does not store or log the content of your mail or calendar. The copy is deleted when your MailOS refuses it, for example after you remove the connected app, and in any case after 180 days.</li>
			</ul>

			<h2>How long we keep it</h2>
			<p>Your mail and files stay until you delete them. Mail in Trash is removed after the number of days you choose in Settings, and files in Drive&apos;s trash after 30 days. A deleted account can be restored for 20 days; after that its mail, files and settings are erased. Recovery copies kept by our hosting provider expire within 30 days.</p>

			<h2>Your choices and rights</h2>
			<ul>
				<li>Export or delete your mail at any time, and change notification previews in Settings.</li>
				<li>Ask us for a copy of your data, a correction, or deletion of your account by writing to <a href="mailto:info@14technologies.com">info@14technologies.com</a>. We reply within 30 days.</li>
			</ul>

			<h2>Security</h2>
			<p>Connections are encrypted with HTTPS. Passwords and access keys are stored only as hashes. Connected apps get short-lived, revocable access limited to the mailboxes you chose.</p>

			<h2>Children</h2>
			<p>MailOS is not meant for children under 13, and we do not knowingly collect their data.</p>

			<h2>Changes</h2>
			<p>If we change this policy, we update the date above, and tell you in the app before important changes take effect.</p>

			<h2>Contact</h2>
			<p>14 Technologies · <a href="mailto:info@14technologies.com">info@14technologies.com</a></p>
		</article>
	);
}
