import Link from "next/link";
import type { ReactNode } from "react";

/** Public legal pages (privacy policy, terms): readable without signing in, linked from app directories. */
export default function LegalLayout({ children }: { children: ReactNode }) {
	return (
		<div className="min-h-dvh bg-background text-foreground">
			<header className="border-b border-border">
				<div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4">
					<Link href="/" className="text-base font-semibold">MailOS</Link>
					<nav className="flex gap-4 text-sm text-muted-foreground">
						<Link href="/privacy" className="hover:text-foreground">Privacy</Link>
						<Link href="/terms" className="hover:text-foreground">Terms</Link>
						<Link href="/login" className="hover:text-foreground">Sign in</Link>
					</nav>
				</div>
			</header>
			<main className="mx-auto max-w-3xl px-5 py-10 text-[15px] leading-7 [&_h1]:mb-2 [&_h1]:text-3xl [&_h1]:font-semibold [&_h2]:mt-9 [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_li]:my-1 [&_p]:my-3 [&_a]:underline">
				{children}
			</main>
			<footer className="border-t border-border">
				<div className="mx-auto max-w-3xl px-5 py-6 text-sm text-muted-foreground">
					MailOS by <a href="https://14technologies.com" className="underline">14 Technologies</a> · <a href="mailto:info@14technologies.com" className="underline">info@14technologies.com</a>
				</div>
			</footer>
		</div>
	);
}
