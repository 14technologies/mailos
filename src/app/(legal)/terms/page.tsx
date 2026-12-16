import type { Metadata } from "next";

export const metadata: Metadata = { title: "Terms of service · MailOS", description: "The terms for using MailOS and connecting AI apps to it." };

export default function TermsPage() {
	return (
		<article>
			<h1>Terms of service</h1>
			<p className="text-sm text-muted-foreground">Last updated 16 December 2026</p>
			<p>These terms cover your use of MailOS at mail.14technologies.com and the MailOS apps, provided by 14 Technologies. By using MailOS you agree to them. The MailOS source code is licensed separately under the <a href="https://github.com/14technologies/mailos/blob/main/LICENSE">AGPL-3.0</a>.</p>

			<h2>Your account</h2>
			<p>Keep your password safe, and tell us if you think someone else is using your account. You are responsible for what is sent from it, including by AI apps you connect and allow to send.</p>

			<h2>Acceptable use</h2>
			<ul>
				<li>No spam: send campaigns only to people who agreed to hear from you, and honour unsubscribes (MailOS adds an unsubscribe link for you).</li>
				<li>No phishing, malware, fraud, harassment, or anything illegal.</li>
				<li>Do not try to break into other accounts or overload the service.</li>
			</ul>
			<p>We may suspend accounts that break these rules, and stop sending that harms delivery for others.</p>

			<h2>Connected AI apps</h2>
			<p>You choose which AI apps can use your mail and what they may do. An AI app can make mistakes; review drafts and keep sending permission off unless you need it. Each AI app is provided by its own company under its own terms.</p>

			<h2>Your content</h2>
			<p>Your mail and files remain yours. You give us permission to store, process and deliver them only to run MailOS for you.</p>

			<h2>Service and changes</h2>
			<p>We work to keep MailOS available and secure, but it is provided as is, without guarantees of uninterrupted service. We may change features; we will tell you in advance about changes that take away something important. To the extent the law allows, 14 Technologies is not liable for indirect losses or lost data.</p>

			<h2>Ending</h2>
			<p>You can stop using MailOS and delete your account at any time. We may end these terms if they are seriously broken, after telling you where possible.</p>

			<h2>Contact</h2>
			<p>14 Technologies · <a href="mailto:info@14technologies.com">info@14technologies.com</a></p>
		</article>
	);
}
