/**
 * Sender logo (BIMI) helpers with no runtime dependencies, so they run in the
 * Worker and in tests alike.
 *
 * BIMI lets inboxes show a brand logo next to a domain's mail. The logo must be
 * an "SVG Tiny Portable/Secure" file: SVG Tiny 1.2 with no scripts, no external
 * references, no raster images, a square shape and a <title>. Most design tools
 * export plain SVG instead, so `prepareBimiSvg` cleans an upload into that
 * profile where it safely can, and explains what to change where it cannot.
 */

export const BIMI_MAX_BYTES = 32 * 1024;
export const BIMI_MAX_UPLOAD_BYTES = 512 * 1024;
export const BIMI_CERT_MAX_BYTES = 64 * 1024;

export type BimiSvgError =
	| "empty"
	| "tooLarge"
	| "notSvg"
	| "raster"
	| "script"
	| "external"
	| "unsupported"
	| "stylesheet"
	| "noSize";

export type BimiSvgResult = { ok: true; svg: string; bytes: number } | { ok: false; error: BimiSvgError; detail?: string };

/** Elements SVG Tiny PS allows (and that are safe to keep). */
const ALLOWED = new Set([
	"svg", "title", "desc", "g", "defs", "path", "rect", "circle", "ellipse", "line",
	"polyline", "polygon", "lineargradient", "radialgradient", "stop", "use", "text",
	"tspan", "solidcolor",
]);

/** Elements whose content is dropped silently: editor data that never renders. */
const DROPPED = new Set(["metadata", "sodipodi:namedview", "inkscape:perspective", "inkscape:grid"]);

/** Presentation properties that may move from `style` or a stylesheet into attributes. */
const PRESENTATION = new Set([
	"fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity",
	"stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray",
	"stroke-dashoffset", "opacity", "stop-color", "stop-opacity", "color", "display",
	"visibility", "font-family", "font-size", "font-weight", "font-style", "text-anchor",
	"solid-color", "solid-opacity", "vector-effect",
]);

/** Attributes kept on any element (besides presentation ones). */
const KEEP_ATTRS = new Set([
	"id", "d", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy",
	"width", "height", "points", "transform", "offset", "gradientunits", "gradienttransform",
	"spreadmethod", "viewbox", "preserveaspectratio", "xlink:href", "href",
]);

const TAG_RE = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<!\[CDATA\[[\s\S]*?\]\]>|<\/?[A-Za-z][^>]*>/g;
const ATTR_RE = /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)')/g;

function escapeText(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(value: string): string {
	return escapeText(value).replace(/"/g, "&quot;");
}

function parseDeclarations(css: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const part of css.split(";")) {
		const index = part.indexOf(":");
		if (index < 0) continue;
		const name = part.slice(0, index).trim().toLowerCase();
		const value = part.slice(index + 1).trim().replace(/\s*!important$/i, "");
		if (name && value) out.set(name, value);
	}
	return out;
}

/**
 * Reads the simple class rules design tools write (`.cls-1{fill:#0f766e}`).
 * Anything richer (element, id or combined selectors, media queries) returns
 * null, because it cannot be applied without a CSS engine.
 */
function parseStylesheet(css: string): Map<string, Map<string, string>> | null {
	const rules = new Map<string, Map<string, string>>();
	const body = css.replace(/\/\*[\s\S]*?\*\//g, "").trim();
	const re = /([^{}]+)\{([^{}]*)\}/g;
	let consumed = 0;
	let match: RegExpExecArray | null;
	while ((match = re.exec(body))) {
		if (body.slice(consumed, match.index).trim()) return null;
		consumed = match.index + match[0].length;
		const declarations = parseDeclarations(match[2]);
		for (const raw of match[1].split(",")) {
			const selector = raw.trim();
			if (!/^\.[A-Za-z_][-A-Za-z0-9_]*$/.test(selector)) return null;
			const name = selector.slice(1);
			const merged = rules.get(name) ?? new Map<string, string>();
			for (const [key, value] of declarations) merged.set(key, value);
			rules.set(name, merged);
		}
	}
	if (body.slice(consumed).trim()) return null;
	return rules;
}

function hasExternalReference(value: string): boolean {
	return /url\(\s*['"]?\s*(?!#)/i.test(value) || /^\s*(https?:|data:|javascript:|\/\/)/i.test(value);
}

type Tag = { name: string; attrs: [string, string][]; selfClosing: boolean };

function parseTag(raw: string): Tag {
	const inner = raw.slice(1, raw.length - 1);
	const selfClosing = /\/\s*$/.test(inner);
	const name = inner.match(/^[A-Za-z][-A-Za-z0-9_:.]*/)?.[0] ?? "";
	const attrs: [string, string][] = [];
	const rest = inner.slice(name.length);
	let match: RegExpExecArray | null;
	ATTR_RE.lastIndex = 0;
	while ((match = ATTR_RE.exec(rest))) attrs.push([match[1], decodeEntities(match[3] ?? match[4] ?? "")]);
	return { name, attrs, selfClosing };
}

function decodeEntities(value: string): string {
	return value
		.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
		.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
		.replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCharCode(parseInt(n, 16)))
		.replace(/&amp;/g, "&");
}

function number(value: string | undefined): number | null {
	if (!value) return null;
	const parsed = Number.parseFloat(value);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function format(value: number): string {
	return String(Math.round(value * 1000) / 1000);
}

/**
 * Turns an uploaded SVG into an SVG Tiny PS file for BIMI. `title` is the
 * brand name the file's <title> carries (inboxes may read it aloud).
 */
export function prepareBimiSvg(input: string, title: string): BimiSvgResult {
	const source = input.replace(/^﻿/, "").trim();
	if (!source) return { ok: false, error: "empty" };
	if (new TextEncoder().encode(source).length > BIMI_MAX_UPLOAD_BYTES) return { ok: false, error: "tooLarge" };
	if (!/<svg[\s>]/i.test(source)) return { ok: false, error: "notSvg" };

	// First pass: collect class rules from <style> elements.
	let classRules = new Map<string, Map<string, string>>();
	for (const match of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
		const css = match[1].replace(/^\s*<!\[CDATA\[/, "").replace(/\]\]>\s*$/, "");
		const parsed = parseStylesheet(css);
		if (!parsed) return { ok: false, error: "stylesheet" };
		for (const [name, declarations] of parsed) {
			const merged = classRules.get(name) ?? new Map<string, string>();
			for (const [key, value] of declarations) merged.set(key, value);
			classRules.set(name, merged);
		}
	}
	const withoutStyles = source.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");

	const out: string[] = [];
	const stack: string[] = [];
	let skipDepth = 0;
	let root: Tag | null = null;
	let rootIndex = -1;
	let cursor = 0;
	const ids = new Set<string>();

	TAG_RE.lastIndex = 0;
	let match: RegExpExecArray | null;
	const tokens: { raw: string; text: string }[] = [];
	while ((match = TAG_RE.exec(withoutStyles))) {
		tokens.push({ raw: match[0], text: withoutStyles.slice(cursor, match.index) });
		cursor = match.index + match[0].length;
	}

	for (const { raw, text } of tokens) {
		const parent = stack[stack.length - 1];
		if (skipDepth === 0 && text.trim() && (parent === "title" || parent === "desc" || parent === "text" || parent === "tspan")) {
			out.push(escapeText(decodeEntities(text.trim())));
		}
		if (raw.startsWith("<!--") || raw.startsWith("<?") || /^<!DOCTYPE/i.test(raw) || raw.startsWith("<![CDATA[")) continue;

		if (raw.startsWith("</")) {
			const name = raw.slice(2, -1).trim().toLowerCase();
			if (skipDepth > 0) {
				if (stack[stack.length - 1] === name) stack.pop();
				skipDepth -= 1;
				continue;
			}
			if (stack[stack.length - 1] === name) {
				stack.pop();
				// The root is closed once, after every open element.
				if (name === "svg") continue;
				out.push(`</${name === "lineargradient" ? "linearGradient" : name === "radialgradient" ? "radialGradient" : name === "solidcolor" ? "solidColor" : name}>`);
			}
			continue;
		}

		const tag = parseTag(raw);
		const name = tag.name.toLowerCase();
		if (skipDepth > 0) {
			if (!tag.selfClosing) {
				stack.push(name);
				skipDepth += 1;
			}
			continue;
		}
		if (name === "image" || name === "feimage") return { ok: false, error: "raster" };
		if (name === "script" || name === "foreignobject" || name === "iframe" || name === "a" || name.startsWith("animate") || name === "set") {
			return { ok: false, error: "script", detail: tag.name };
		}
		if (DROPPED.has(name) || name.includes(":")) {
			if (!tag.selfClosing) {
				stack.push(name);
				skipDepth = 1;
			}
			continue;
		}
		if (!ALLOWED.has(name)) return { ok: false, error: "unsupported", detail: tag.name };
		if (name === "svg" && root) return { ok: false, error: "unsupported", detail: "svg" };

		// Merge presentation styles: stylesheet classes first, then inline style.
		const props = new Map<string, string>();
		const attrs = new Map<string, string>();
		for (const [key, value] of tag.attrs) {
			const lower = key.toLowerCase();
			// Namespace declarations are identifiers, not links; the root gets its own.
			if (lower === "xmlns" || lower.startsWith("xmlns:")) continue;
			if (lower.startsWith("on")) return { ok: false, error: "script", detail: key };
			if ((lower === "href" || lower === "xlink:href") && !value.trim().startsWith("#")) return { ok: false, error: "external" };
			if (hasExternalReference(value) && lower !== "d" && lower !== "points") return { ok: false, error: "external" };
			if (lower === "class") {
				for (const className of value.split(/\s+/)) {
					for (const [prop, propValue] of classRules.get(className) ?? []) props.set(prop, propValue);
				}
			} else if (lower === "style") {
				for (const [prop, propValue] of parseDeclarations(value)) props.set(prop, propValue);
			} else if (PRESENTATION.has(lower)) {
				attrs.set(lower, value);
			} else if (KEEP_ATTRS.has(lower)) {
				attrs.set(lower === "xlink:href" ? "xlink:href" : lower, value);
			}
		}
		for (const [prop, value] of props) {
			if (!PRESENTATION.has(prop)) continue;
			if (hasExternalReference(value)) return { ok: false, error: "external" };
			attrs.set(prop, value);
		}
		if (attrs.has("id")) ids.add(attrs.get("id") ?? "");

		if (name === "svg") {
			root = { name, attrs: [...attrs.entries()], selfClosing: false };
			rootIndex = out.length;
			out.push("");
			stack.push(name);
			continue;
		}
		if (!root) return { ok: false, error: "notSvg" };

		const outName = name === "lineargradient" ? "linearGradient" : name === "radialgradient" ? "radialGradient" : name === "solidcolor" ? "solidColor" : name;
		const attrText = [...attrs.entries()]
			.map(([key, value]) => {
				const outKey = key === "viewbox" ? "viewBox" : key === "gradientunits" ? "gradientUnits" : key === "gradienttransform" ? "gradientTransform" : key === "spreadmethod" ? "spreadMethod" : key === "preserveaspectratio" ? "preserveAspectRatio" : key;
				return ` ${outKey}="${escapeAttr(value)}"`;
			})
			.join("");
		if (name === "title" && stack.length === 1) {
			// The brand name replaces the file's own top-level title.
			if (!tag.selfClosing) {
				stack.push(name);
				skipDepth = 1;
			}
			continue;
		}
		if (tag.selfClosing) {
			out.push(`<${outName}${attrText}/>`);
		} else {
			out.push(`<${outName}${attrText}>`);
			stack.push(name);
		}
	}
	if (!root) return { ok: false, error: "notSvg" };
	while (stack.length > 0 && stack[stack.length - 1] !== "svg") out.push(`</${stack.pop()}>`);

	// Square the canvas: BIMI logos are shown in squares and circles.
	const rootAttrs = new Map(root.attrs);
	let box = rootAttrs.get("viewbox")?.trim().split(/[\s,]+/).map(Number);
	if (!box || box.length !== 4 || box.some((value) => !Number.isFinite(value)) || box[2] <= 0 || box[3] <= 0) {
		const width = number(rootAttrs.get("width"));
		const height = number(rootAttrs.get("height"));
		if (!width || !height) return { ok: false, error: "noSize" };
		box = [0, 0, width, height];
	}
	let [minX, minY, width, height] = box;
	if (width !== height) {
		const size = Math.max(width, height);
		minX -= (size - width) / 2;
		minY -= (size - height) / 2;
		width = size;
		height = size;
	}
	const rootPresentation = [...rootAttrs.entries()]
		.filter(([key]) => PRESENTATION.has(key))
		.map(([key, value]) => ` ${key}="${escapeAttr(value)}"`)
		.join("");
	const usesXlink = out.some((part) => part.includes("xlink:href="));
	out[rootIndex] =
		`<svg xmlns="http://www.w3.org/2000/svg"${usesXlink ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : ""} version="1.2" baseProfile="tiny-ps"` +
		` viewBox="${format(minX)} ${format(minY)} ${format(width)} ${format(height)}"${rootPresentation}>` +
		`<title>${escapeText(title.trim() || "Logo")}</title>`;
	out.push("</svg>");

	// Local references must point at ids that exist.
	for (const part of out) {
		for (const ref of part.matchAll(/(?:href="#|url\(#)([^")]+)/g)) {
			if (!ids.has(ref[1])) return { ok: false, error: "external" };
		}
	}

	const svg = `<?xml version="1.0" encoding="UTF-8"?>\n${out.join("")}\n`;
	const bytes = new TextEncoder().encode(svg).length;
	if (bytes > BIMI_MAX_BYTES) return { ok: false, error: "tooLarge" };
	return { ok: true, svg, bytes };
}

/** Whether a PEM file holds at least one certificate and nothing private. */
export function isBimiCertificate(pem: string): boolean {
	if (new TextEncoder().encode(pem).length > BIMI_CERT_MAX_BYTES) return false;
	if (/PRIVATE KEY/.test(pem)) return false;
	return /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.test(pem);
}

/** The TXT value published at `default._bimi.<domain>`. */
export function bimiRecordValue(logoUrl: string, certificateUrl?: string | null): string {
	return `v=BIMI1; l=${logoUrl}; a=${certificateUrl ?? ""};`;
}

export type DmarcPolicy = { policy: "none" | "quarantine" | "reject" | null; pct: number; raw: string | null };

/** Reads p= and pct= from a DMARC record. */
export function parseDmarc(record: string | null | undefined): DmarcPolicy {
	if (!record || !/v=DMARC1/i.test(record)) return { policy: null, pct: 100, raw: record ?? null };
	const tags = new Map(
		record.split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
			const index = part.indexOf("=");
			return [part.slice(0, index).trim().toLowerCase(), part.slice(index + 1).trim()] as [string, string];
		}),
	);
	const p = tags.get("p")?.toLowerCase();
	const pct = Number.parseInt(tags.get("pct") ?? "100", 10);
	return {
		policy: p === "none" || p === "quarantine" || p === "reject" ? p : null,
		pct: Number.isFinite(pct) ? pct : 100,
		raw: record,
	};
}

/** BIMI needs DMARC at quarantine or reject, applied to all mail. */
export function dmarcAllowsBimi(dmarc: DmarcPolicy): boolean {
	return (dmarc.policy === "quarantine" || dmarc.policy === "reject") && dmarc.pct >= 100;
}

/**
 * The DMARC record with its policy raised to quarantine for all mail, keeping
 * every other tag (reports, alignment) as it was.
 */
export function enforcedDmarcRecord(record: string | null | undefined): string {
	if (!record || !/v=DMARC1/i.test(record)) return "v=DMARC1; p=quarantine";
	const parts = record.split(";").map((part) => part.trim()).filter(Boolean);
	const out: string[] = [];
	let hasPolicy = false;
	for (const part of parts) {
		const key = part.slice(0, part.indexOf("=")).trim().toLowerCase();
		if (key === "p") {
			hasPolicy = true;
			const current = part.slice(part.indexOf("=") + 1).trim().toLowerCase();
			out.push(current === "reject" ? "p=reject" : "p=quarantine");
		} else if (key === "pct") {
			continue;
		} else {
			out.push(part);
		}
	}
	if (!hasPolicy) out.splice(1, 0, "p=quarantine");
	return out.join("; ");
}
