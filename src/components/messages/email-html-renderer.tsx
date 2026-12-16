"use client";

import { useLanguage } from "@/components/language-provider";
import { useEffect, useRef, useState } from "react";
import { prepareReaderEmailHtml } from "@/lib/remote-images/reader";
import { collapseQuotedEmailHtml } from "@/app/(dashboard)/inbox/[messageId]/quote-collapse-utils";

const BASE_STYLE = `
:host { display:block; min-width:0; isolation:isolate; contain:paint; }
:host(.mf-dark) { filter:invert(1) hue-rotate(180deg) contrast(var(--mf-contrast, 0.86)); }
:host(.mf-dark) img, :host(.mf-dark) video, :host(.mf-dark) picture { filter:contrast(var(--mf-contrast-undo, 1.16)) hue-rotate(180deg) invert(1); }
img { max-width:100% !important; height:auto; }
table { max-width:100% !important; }
pre { white-space:pre-wrap; }
.email-quote-toggle { margin-top:1.4em; }
.email-quote-toggle > summary { cursor:pointer; list-style:none; width:26px; border-radius:20px; background:#ececec; text-align:center; }
.email-quote-toggle > summary::-webkit-details-marker { display:none; }
.email-quote-toggle > summary::before { content:'•••'; }
.email-quote-content { display:flow-root; }
`;

/** Smallest scale a wide email is shrunk to; anything wider can still be scrolled. */
const MIN_FIT_SCALE = 0.35;

function parseRgb(value: string): [number, number, number, number] | null {
	const match = value.match(/rgba?\(([^)]+)\)/);
	if (!match) return null;
	const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
	if (parts.length < 3 || parts.some(Number.isNaN)) return null;
	return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
}

const luminance = ([r, g, b]: [number, number, number, number]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** The colour actually painted behind an element: the first opaque background above it. */
function surfaceLuminance(element: Element | null): number {
	for (let node = element; node; node = node.parentElement) {
		const color = parseRgb(window.getComputedStyle(node).backgroundColor);
		if (color && color[3] > 0.9) return luminance(color);
	}
	return 0.05;
}

/**
 * Some senders design their mail with a dark background already. Inverting it would turn it into
 * a glaring white block in the dark theme, so such mail is shown as it is.
 */
function isDarkDesigned(body: Element, width: number): boolean {
	const queue: Element[] = [body];
	for (let seen = 0; queue.length && seen < 120; seen++) {
		const node = queue.shift()!;
		const color = parseRgb(window.getComputedStyle(node).backgroundColor);
		if (color && color[3] > 0.9 && (node as HTMLElement).offsetWidth >= width * 0.6) return luminance(color) < 0.35;
		queue.push(...Array.from(node.children));
	}
	return false;
}

export function EmailHtmlRenderer({ html, className, preserveLeadingQuote = false, autoAllowRemote = false, onAllowRemote }: {
	html: string; className?: string; preserveLeadingQuote?: boolean;
	/** Load remote content without a click; the reader can still block it. */
	autoAllowRemote?: boolean;
	/** Called when the reader chooses to load remote content. */
	onAllowRemote?: () => void;
}) {
	const { t } = useLanguage();
	const quoteToggleLabel = t("message.quote.toggle");
	const host = useRef<HTMLDivElement>(null);
	const [choice, setChoice] = useState<{ source: string; allow: boolean } | null>(null);
	const [hasRemote, setHasRemote] = useState(false);
	const allowRemote = choice?.source === html ? choice.allow : autoAllowRemote;
	// Mail is authored for white paper. Under the dark theme it is inverted
	// (images inverted back) instead of glaring as a white slab.
	// The inversion is tuned so the mail's white paper becomes exactly the colour behind it: no box.
	const [darkDesigned, setDarkDesigned] = useState(false);
	useEffect(() => {
		const root = document.documentElement;
		const sync = () => {
			const element = host.current;
			if (!element) return;
			const dark = root.classList.contains("dark") && !darkDesigned;
			element.classList.toggle("mf-dark", dark);
			element.classList.toggle("mf-native", root.classList.contains("dark") && darkDesigned);
			if (!dark) return;
			const surface = surfaceLuminance(element.parentElement);
			const contrast = Math.min(1, Math.max(0.6, 1 - 2 * surface));
			element.style.setProperty("--mf-contrast", contrast.toFixed(3));
			element.style.setProperty("--mf-contrast-undo", (1 / contrast).toFixed(3));
		};
		sync();
		const observer = new MutationObserver(() => window.requestAnimationFrame(sync));
		observer.observe(root, { attributes: true, attributeFilter: ["class"] });
		return () => observer.disconnect();
	}, [darkDesigned]);
	useEffect(() => {
		if (!host.current) return;
		host.current.dir = document.documentElement.dir || "ltr";
		const root = host.current.shadowRoot ?? host.current.attachShadow({ mode: "open" });
		const prepared = prepareReaderEmailHtml(html, {
			reader: true,
			allowRemote,
			proxyRemote: document.documentElement.dataset.remoteImageProxy !== "disabled",
		});
		setHasRemote(prepared.hasRemote);
		const base = document.createElement("style");
		base.textContent = `${BASE_STYLE}\n${prepared.rootTag} { display:block; font:14px/1.5 Arial,sans-serif; color:#202124; background:#fff; color-scheme:light; }\n${prepared.bodyTag} { display:block; }\n:host(.mf-dark) ${prepared.rootTag}, :host(.mf-native) ${prepared.rootTag} { background:transparent; }\n${prepared.bodyTag} { overflow-wrap:break-word; }\n${prepared.bodyTag} a { overflow-wrap:anywhere; }`;
		const content = document.createElement("template");
		content.innerHTML = collapseQuotedEmailHtml(prepared.html, preserveLeadingQuote, quoteToggleLabel) ?? "";
		root.replaceChildren(base, content.content);
		const mailBody = root.querySelector(prepared.bodyTag);
		// An LTR scroller cannot reach left-side overflow from an RTL email.
		if (mailBody) host.current.dir = window.getComputedStyle(mailBody).direction;
		// Document fragment navigation does not automatically find IDs inside a shadow tree.
		const navigate = (event: Event) => {
			const target = event.target as Element | null;
			const anchor = target?.closest("a[href]");
			const href = anchor?.getAttribute("href");
			if (!href?.startsWith("#")) return;
			event.preventDefault();
			try {
				const id = decodeURIComponent(href.slice(1));
				const destination = root.getElementById(id) ?? Array.from(root.querySelectorAll("a[name]")).find(node => node.getAttribute("name") === id);
				destination?.scrollIntoView({ block: "start" });
			} catch { /* Ignore malformed fragments. */ }
		};
		root.addEventListener("click", navigate);
		const paper = root.querySelector(prepared.rootTag) as HTMLElement | null;
		setDarkDesigned(Boolean(mailBody && isDarkDesigned(mailBody, host.current.clientWidth)));
		// Mail written for a 600px desktop window is shrunk to the screen, like a phone mail app,
		// instead of scrolling sideways.
		const element = host.current;
		// Long unbroken text (a pasted link, a tracking code) may wrap anywhere; ordinary words never split.
		if (paper) {
			const walker = document.createTreeWalker(paper, NodeFilter.SHOW_TEXT);
			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				if (/\S{28,}/.test(node.textContent ?? "") && node.parentElement) node.parentElement.style.overflowWrap = "anywhere";
			}
		}
		let frame = 0;
		const fit = () => {
			if (!paper) return;
			paper.style.zoom = "";
			const available = element.clientWidth;
			// First let fixed-width layouts (a 600px table, a 640px column) reflow to the screen.
			if (available > 0 && paper.scrollWidth > available + 1) {
				for (const node of Array.from(paper.querySelectorAll<HTMLElement>("table, td, th, div, center, p"))) {
					if (node.offsetWidth <= available + 1) continue;
					const tag = node.tagName;
					node.style.setProperty("max-width", "100%", "important");
					node.style.setProperty("width", tag === "TABLE" ? "100%" : "auto", "important");
					if (tag === "TD" || tag === "TH") node.removeAttribute("width");
				}
			}
			const needed = paper.scrollWidth;
			if (available > 0 && needed > available + 1) paper.style.zoom = String(Math.max(MIN_FIT_SCALE, available / needed));
		};
		const scheduleFit = () => { window.cancelAnimationFrame(frame); frame = window.requestAnimationFrame(fit); };
		fit();
		let width = element.clientWidth;
		const resize = new ResizeObserver(() => {
			if (element.clientWidth === width) return;
			width = element.clientWidth;
			scheduleFit();
		});
		resize.observe(element);
		root.addEventListener("load", scheduleFit, true);
		return () => {
			root.removeEventListener("click", navigate);
			root.removeEventListener("load", scheduleFit, true);
			resize.disconnect();
			window.cancelAnimationFrame(frame);
		};
	}, [html, allowRemote, preserveLeadingQuote, quoteToggleLabel]);
	return <div className={`min-w-0 max-w-full ${className ?? ""}`}>
		{hasRemote && <div className="mb-2 flex justify-end">
			<button type="button" aria-pressed={allowRemote} className="rounded px-2 py-1 text-xs text-blue-600 hover:bg-blue-50"
				onClick={() => {
					if (!allowRemote) onAllowRemote?.();
					setChoice({ source: html, allow: !allowRemote });
				}}>
				{allowRemote ? null : t("message.allowRemote")}
			</button>
		</div>}
		<div className="max-w-full overflow-x-auto" ref={host} />
	</div>;
}
