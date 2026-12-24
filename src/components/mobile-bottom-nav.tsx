"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { Pencil } from "@/components/icons";
import { useCompose } from "@/components/compose/compose-context";
import { getAppSection } from "./app-sections";
import { useLanguage } from "./language-provider";
import { useSidebar } from "./sidebar-state";
import { useApps, type AppLink } from "./use-apps";
import { isMessageReadingPath } from "./messages/reading-path";

function Tab({ href, label, icon: Icon, active, unread }: AppLink) {
	return (
		<Link
			href={href}
			aria-current={active ? "page" : undefined}
			className={clsx("relative flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-[11px] font-medium", active ? "text-neutral-950" : "text-neutral-600")}
		>
			<span className="relative">
				<span className={clsx("flex h-7 w-14 items-center justify-center", active && "mailos-tab-active")}>
					<Icon size={22} />
				</span>
				{!!unread && (
					<span className="mailos-solid absolute -top-1.5 end-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none ring-2 ring-white">
						{unread > 99 ? "99+" : unread}
					</span>
				)}
			</span>
			<span className="max-w-full truncate">{label}</span>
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
			className="mailos-solid fixed end-4 z-30 flex h-14 min-w-14 items-center justify-center gap-2.5 rounded-full px-4 text-[15px] font-medium shadow-[0_6px_16px_rgb(0_0_0/0.22)] md:hidden"
			style={{ bottom: "calc(var(--bottom-nav, 0px) + 1rem)" }}
		>
			<Pencil size={22} />
			{extended && <span className="pe-1">{label}</span>}
		</button>
	);
}

/**
 * Phone navigation: MailOS's apps at the bottom where thumbs reach, on every screen, in the same
 * order as the desktop rail. Folders are tabs above the mail list; the Compose button floats over it.
 * Hidden from tablet width up.
 */
export function MobileBottomNav() {
	const { t } = useLanguage();
	const pathname = usePathname() ?? "";
	const { mobileOpen } = useSidebar();
	const { openComposer, open: composing } = useCompose();
	const apps = useApps();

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

	return (
		<>
			{getAppSection(pathname) === "mail" && !mobileOpen && !isReadingOrComposing(pathname) && <ComposeFab label={t("navigation.compose")} onOpen={openComposer} />}
			<nav
				aria-label={t("bottomNav.label")}
				className="shrink-0 border-t border-neutral-200 bg-white md:hidden"
				style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
			>
				<div className="grid h-16 items-center" style={{ gridTemplateColumns: `repeat(${apps.length}, minmax(0, 1fr))` }}>
					{apps.map((app) => <Tab key={app.id} {...app} />)}
				</div>
			</nav>
		</>
	);
}
