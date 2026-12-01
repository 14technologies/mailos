import { parseFragment, serialize, type DefaultTreeAdapterTypes } from "parse5";

/**
 * Server-side cleanup for small pieces of HTML people paste into settings (email layouts,
 * signatures). Runs without a DOM, so it works on Workers and Node alike. It removes
 * scripts, active content, event handlers and unsafe URLs; it is not a layout sanitizer.
 */

const BLOCKED_TAGS = new Set([
	"applet", "audio", "base", "button", "embed", "form", "frame", "frameset", "iframe", "input", "link",
	"meta", "noscript", "object", "portal", "script", "select", "source", "template", "textarea", "video",
]);
const URL_ATTRIBUTES = new Set(["action", "background", "formaction", "href", "poster", "src", "xlink:href"]);
const UNSAFE_STYLE = /(?:expression\s*\(|javascript\s*:|vbscript\s*:|@import|behavior\s*:|-moz-binding|url\s*\(\s*["']?\s*(?:javascript:|vbscript:|data:text\/html))/i;
const SAFE_URL = /^(?:https?:|mailto:|tel:|cid:|#)/i;
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i;
const TEMPLATE_PLACEHOLDER = /^\s*\{\{(?:logo|content|appName|year)\}\}\s*$/i;

export type HtmlFragmentSanitizeOptions = {
	/** Extra tags removed with their content, e.g. `style` for signatures. */
	blockTags?: readonly string[];
	/** Keep `{{logo}}`-style placeholders in URL attributes (email layout templates). */
	allowTemplatePlaceholders?: boolean;
	/** Keep inline base64 PNG/JPEG/GIF/WebP images in `src` (pasted signature logos). */
	allowDataImages?: boolean;
};

export function sanitizeHtmlFragment(source: string, options: HtmlFragmentSanitizeOptions = {}): string {
	const blocked = new Set([...BLOCKED_TAGS, ...(options.blockTags ?? []).map((tag) => tag.toLowerCase())]);
	const fragment = parseFragment(source);
	const keep = (node: DefaultTreeAdapterTypes.Node): boolean => {
		if (node.nodeName === "#comment") return false;
		if ("tagName" in node) {
			if (blocked.has(node.tagName.toLowerCase())) return false;
			node.attrs = node.attrs.filter((attribute) => {
				const name = attribute.name.toLowerCase();
				const value = attribute.value.trim();
				if (name.startsWith("on") || name === "srcdoc" || name === "formaction" || name === "is") return false;
				if (name === "style" && UNSAFE_STYLE.test(value)) return false;
				if (URL_ATTRIBUTES.has(name) || name.endsWith(":href")) {
					if (options.allowTemplatePlaceholders && TEMPLATE_PLACEHOLDER.test(value)) return true;
					if (options.allowDataImages && name === "src" && DATA_IMAGE.test(value)) return true;
					return SAFE_URL.test(value);
				}
				return true;
			});
		}
		if ("childNodes" in node) node.childNodes = node.childNodes.filter(keep);
		// <template> content lives outside childNodes; it is blocked above, so nothing to walk.
		return true;
	};
	fragment.childNodes = fragment.childNodes.filter(keep);
	return serialize(fragment);
}

/** True when a stored signature is markup rather than plain text (mirrors the composer's check). */
export function looksLikeHtml(value: string | null | undefined): boolean {
	return /<\/?[a-z][a-z0-9]*[\s>/]/i.test(value ?? "");
}

/**
 * Signatures are inserted into every message, so they get the strictest cleanup: no
 * `<style>` blocks (they would restyle the whole email), no head-only tags, no scripts or
 * handlers. Plain-text signatures pass through untouched.
 */
export function sanitizeSignature(value: string | null | undefined): string | null {
	const trimmed = value?.trim() ?? "";
	if (!trimmed) return null;
	if (!looksLikeHtml(trimmed)) return trimmed;
	const cleaned = sanitizeHtmlFragment(trimmed, { blockTags: ["style", "title", "head"], allowDataImages: true }).trim();
	return cleaned || null;
}
