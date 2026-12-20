"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { FileText, Inbox, Menu, Pencil, Send } from "@/components/icons";
import type { LucideIcon } from "@/components/icons";
import { useCompose } from "@/components/compose/compose-context";
import { useSelectedMailbox } from "@/components/mailbox-provider";
import { useMessageCounts } from "@/hooks/use-message-counts";
import { useLanguage } from "./language-provider";
import { useSidebar } from "./sidebar-state";
import { isMessageReadingPath } from "./messages/reading-path";

type TabProps = {
	href: string;
	label: string;
	icon: LucideIcon;
	active: boolean;
	badge?: number;
};

function Tab({ href, label, icon: Icon, active, badge }: TabProps) {
	return (
		<Link
			href={href}
			aria-current={active ? "page" : undefined}
			className={clsx("relative flex min-h-12 flex-col items-center justify-center gap-1 text-xs font-medium", active ? "text-neutral-900" : "text-neutral-600")}
		>
			<span className={clsx("relative flex h-8 w-16 items-center justify-center rounded-full", active && "bg-blue-100 text-blue-900")}>
				<Icon size={22} />
				{!!badge && badge > 0 && (
					<span className="absolute -top-0.5 right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white">
						{badge > 99 ? "99+" : badge}
					</span>
				)}
			</span>
			{label}
		</Link>
	);
}

// Message pages (/inbox/<id>, /folders/<folder>/<id>…) and the full compose page hide the Compose
// button: the reader has its own reply actions.
function isReadingOrComposing(pathname: string): boolean {
	const parts = pathname.split("/").filter(Boolean);
	if (parts[0] === "compose") return true;
	return parts[0] === "folders" ? parts.length >= 3 : parts.length >= 2;
}

/** Extended Compose button: label while at rest, icon only while scrolling down. */
function ComposeFab({ label, onOpen }: { label: string; onOpen: () => void }) {
	const [extended, setExtended] = useState(true);
	useEffect(() => {
		// Lists scroll inside their own containers; scroll events do not bubble, so listen in capture.
		const last = new WeakMap<EventTarget, number>();
		const onScroll = (event: Event) => {
			const target = event.target;
			if (!(target instanceof HTMLElement)) return;
			const top = target.scrollTop;
			const previous = last.get(target) ?? 0;
			if (Math.abs(top - previous) < 8) return;
			setExtended(top < previous || top < 24);
			last.set(target, top);
		};
		document.addEventListener("scroll", onScroll, { capture: true, passive: true });
		return () => document.removeEventListener("scroll", onScroll, { capture: true });
	}, []);
	return (
		<button
			type="button"
			onClick={onOpen}
			aria-label={label}
			className="fixed right-4 z-30 flex h-14 min-w-14 items-center justify-center gap-3 rounded-2xl bg-blue-100 px-4 text-[15px] font-medium text-blue-950 hover:bg-blue-200 shadow-[0_1px_3px_rgb(0_0_0/0.3),0_4px_8px_3px_rgb(0_0_0/0.15)] md:hidden"
			style={{ bottom: "calc(var(--bottom-nav, 0px) + 1rem)" }}
		>
			<Pencil size={22} />
			{extended && <span className="pr-1">{label}</span>}
		</button>
	);
}

/**
 * Phone navigation: Inbox, Drafts, Sent and Menu at the bottom where thumbs reach,
 * with the Compose button floating above it on mail lists. Menu opens the section's full menu
 * (folders, settings…). Hidden from tablet width up.
 */
export function MobileBottomNav() {
	const { t } = useLanguage();
	const pathname = usePathname() ?? "";
	const { toggle, mobileOpen } = useSidebar();
	const { openComposer, open: composing } = useCompose();
	// Same count as the menu's Inbox: the selected mailbox.
	const { selectedMailbox, isLoading } = useSelectedMailbox();
	const { counts } = useMessageCounts(selectedMailbox?.id, !isLoading);

	const inCalendar = pathname.startsWith("/calendar") || pathname.startsWith("/booking");
	const inDrive = pathname.startsWith("/drive");
	const inMail = !inCalendar && !inDrive;
	const isAt = (href: string) => !mobileOpen && (pathname === href || pathname.startsWith(`${href}/`));
	const unread = counts.folders.inbox?.unread ?? 0;

	const [typing, setTyping] = useState(false);
	// An open message is full screen on phones, with Reply, Reply all and Forward at the bottom instead.
	const hidden = composing || typing || isMessageReadingPath(pathname);

	// Floating buttons (New event, install banner, uploads) read this to sit above the bar on phones.
	useEffect(() => {
		const root = document.documentElement;
		root.style.setProperty("--bottom-nav", hidden ? "0px" : "calc(4rem + env(safe-area-inset-bottom))");
		return () => {
			root.style.removeProperty("--bottom-nav");
		};
	}, [hidden]);

	useEffect(() => {
		const isField = (element: Element | null) =>
			!!element && (element instanceof HTMLTextAreaElement || (element as HTMLElement).isContentEditable
				|| (element instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "range", "color", "file"].includes(element.type)));
		const update = () => setTyping(isField(document.activeElement));
		const later = () => requestAnimationFrame(update);
		document.addEventListener("focusin", update);
		document.addEventListener("focusout", later);
		return () => {
			document.removeEventListener("focusin", update);
			document.removeEventListener("focusout", later);
		};
	}, []);

	// The phone composer covers the screen, and while typing the keyboard needs the space;
	// the bar comes back when either ends.
	if (hidden) return null;

	// The three mail places people open most; Calendar, Drive and everything else are in Menu.
	const tabs = [
		<Tab key="inbox" href="/inbox" label={t("navigation.inbox")} icon={Inbox} active={isAt("/inbox")} badge={unread} />,
		<Tab key="drafts" href="/drafts" label={t("navigation.drafts")} icon={FileText} active={isAt("/drafts")} />,
		<Tab key="sent" href="/sent" label={t("navigation.sent")} icon={Send} active={isAt("/sent")} />,
	];

	return (
		<>
			{inMail && !mobileOpen && !isReadingOrComposing(pathname) && <ComposeFab label={t("navigation.compose")} onOpen={openComposer} />}
			<nav
				aria-label={t("bottomNav.label")}
				className="shrink-0 border-t border-neutral-200 bg-white md:hidden"
				style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
			>
				<div className="grid h-16 items-center" style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}>
					{tabs}
					<button
						type="button"
						onClick={toggle}
						aria-expanded={mobileOpen}
						className={clsx("flex min-h-12 flex-col items-center justify-center gap-1 text-xs font-medium", mobileOpen ? "text-neutral-900" : "text-neutral-600")}
					>
						<span className={clsx("flex h-8 w-16 items-center justify-center rounded-full", mobileOpen && "bg-blue-100 text-blue-900")}><Menu size={22} /></span>
						{t("bottomNav.menu")}
					</button>
				</div>
			</nav>
		</>
	);
}
