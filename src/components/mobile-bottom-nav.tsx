"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { CalendarDays, HardDrive, Inbox, Menu, Pencil } from "@/components/icons";
import type { LucideIcon } from "@/components/icons";
import { useCompose } from "@/components/compose/compose-context";
import { useSelectedMailbox } from "@/components/mailbox-provider";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useMessageCounts } from "@/hooks/use-message-counts";
import { useLanguage } from "./language-provider";
import { useSidebar } from "./sidebar-state";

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
			<span className={clsx("relative flex h-8 w-16 items-center justify-center rounded-full", active && "bg-[#c2e7ff] text-[#001d35]")}>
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
// button, as in Gmail: the reader has its own reply actions.
function isReadingOrComposing(pathname: string): boolean {
	const parts = pathname.split("/").filter(Boolean);
	if (parts[0] === "compose") return true;
	return parts[0] === "folders" ? parts.length >= 3 : parts.length >= 2;
}

/** Gmail's extended Compose button: label while at rest, icon only while scrolling down. */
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
			className="fixed right-4 z-30 flex h-14 min-w-14 items-center justify-center gap-3 rounded-2xl bg-[#c2e7ff] px-4 text-[15px] font-medium text-[#001d35] shadow-[0_1px_3px_rgb(0_0_0/0.3),0_4px_8px_3px_rgb(0_0_0/0.15)] md:hidden"
			style={{ bottom: "calc(var(--bottom-nav, 0px) + 1rem)" }}
		>
			<Pencil size={22} />
			{extended && <span className="pr-1">{label}</span>}
		</button>
	);
}

/**
 * Phone navigation, Gmail-style: Mail, Calendar, Drive and Menu at the bottom where thumbs reach,
 * with the Compose button floating above it on mail lists. Menu opens the section's full menu
 * (folders, settings…). Hidden from tablet width up.
 */
export function MobileBottomNav() {
	const { t } = useLanguage();
	const pathname = usePathname() ?? "";
	const { toggle, mobileOpen } = useSidebar();
	const { openComposer, open: composing } = useCompose();
	const user = useCurrentUser();
	// Same count as the menu's Inbox: the selected mailbox.
	const { selectedMailbox, isLoading } = useSelectedMailbox();
	const { counts } = useMessageCounts(selectedMailbox?.id, !isLoading);

	const inCalendar = pathname.startsWith("/calendar") || pathname.startsWith("/booking");
	const inDrive = pathname.startsWith("/drive");
	const inMail = !inCalendar && !inDrive;
	const unread = counts.folders.inbox?.unread ?? 0;

	const [typing, setTyping] = useState(false);
	const hidden = composing || typing;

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

	const tabs = [
		<Tab key="mail" href="/inbox" label={t("bottomNav.mail")} icon={Inbox} active={inMail && !mobileOpen} badge={unread} />,
		user?.calendarEnabled === false ? null : <Tab key="calendar" href="/calendar" label={t("bottomNav.calendar")} icon={CalendarDays} active={inCalendar && !mobileOpen} />,
		user?.driveEnabled === false ? null : <Tab key="drive" href="/drive" label={t("bottomNav.drive")} icon={HardDrive} active={inDrive && !mobileOpen} />,
	].filter(Boolean);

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
						<span className={clsx("flex h-8 w-16 items-center justify-center rounded-full", mobileOpen && "bg-[#c2e7ff] text-[#001d35]")}><Menu size={22} /></span>
						{t("bottomNav.menu")}
					</button>
				</div>
			</nav>
		</>
	);
}
