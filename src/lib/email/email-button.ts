/**
 * Call-to-action buttons that people insert into a message from the composer. The markup is the
 * email-safe kind: nested presentation tables, inline styles and a plain <a>, no CSS classes, no
 * scripts and no conditional comments (the composer's sanitizer drops those). Shared by the button
 * dialog (preview) and the HTML mode (snippet), and pure so tests can run it without a browser.
 */

export type EmailButtonKind = "link" | "email" | "phone" | "whatsapp";
export type EmailButtonVariant = "filled" | "outline" | "soft" | "text";
export type EmailButtonSize = "sm" | "md" | "lg";
export type EmailButtonShape = "square" | "rounded" | "pill";
export type EmailButtonAlign = "left" | "center" | "right";

export type EmailButtonOptions = {
	kind: EmailButtonKind;
	/** URL, email address or phone number, depending on the kind. */
	target: string;
	/** Email: subject line. WhatsApp: the message typed in for the reader. Ignored otherwise. */
	extra: string;
	label: string;
	variant: EmailButtonVariant;
	/** Button colour, #rrggbb. */
	color: string;
	/** Label colour, #rrggbb; null picks black or white for contrast. */
	textColor: string | null;
	size: EmailButtonSize;
	shape: EmailButtonShape;
	align: EmailButtonAlign;
	fullWidth: boolean;
	bold: boolean;
};

export const EMAIL_BUTTON_KINDS: EmailButtonKind[] = ["link", "email", "phone", "whatsapp"];
export const EMAIL_BUTTON_VARIANTS: EmailButtonVariant[] = ["filled", "outline", "soft", "text"];
export const EMAIL_BUTTON_SIZES: EmailButtonSize[] = ["sm", "md", "lg"];
export const EMAIL_BUTTON_SHAPES: EmailButtonShape[] = ["square", "rounded", "pill"];
export const EMAIL_BUTTON_ALIGNS: EmailButtonAlign[] = ["left", "center", "right"];
export const EMAIL_BUTTON_COLORS = ["#111111", "#1a73e8", "#0f9d58", "#25d366", "#d93025", "#f29900", "#7c3aed", "#db2777"];
export const EMAIL_BUTTON_LABEL_MAX = 80;

export const DEFAULT_EMAIL_BUTTON: EmailButtonOptions = {
	kind: "link",
	target: "",
	extra: "",
	label: "",
	variant: "filled",
	color: "#1a73e8",
	textColor: null,
	size: "md",
	shape: "rounded",
	align: "left",
	fullWidth: false,
	bold: true,
};

const HEX = /^#[0-9a-f]{6}$/i;
const FONT = "Arial,Helvetica,sans-serif";
const SIZES: Record<EmailButtonSize, { font: number; line: number; padY: number; padX: number }> = {
	sm: { font: 13, line: 18, padY: 8, padX: 16 },
	md: { font: 15, line: 20, padY: 12, padX: 24 },
	lg: { font: 17, line: 22, padY: 16, padX: 32 },
};
const RADIUS: Record<EmailButtonShape, number> = { square: 3, rounded: 8, pill: 999 };

function escapeHtml(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function safeColor(value: string | null | undefined, fallback: string): string {
	return value && HEX.test(value) ? value.toLowerCase() : fallback;
}

/**
 * White or near-black label text. White wins whenever it reaches 3:1 contrast (the bar for bold,
 * button-sized text), so brand blues and greens get the white label people expect.
 */
export function buttonTextColorOn(hex: string): string {
	const color = safeColor(hex, DEFAULT_EMAIL_BUTTON.color);
	const [r, g, b] = [1, 3, 5].map((index) => {
		const channel = parseInt(color.slice(index, index + 2), 16) / 255;
		return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
	});
	const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
	return 1.05 / (luminance + 0.05) >= 3 ? "#ffffff" : "#111111";
}

/** The colour mixed with white: a light tint for the "soft" style. */
function tint(hex: string, amount: number): string {
	const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
	return `#${channels.map((channel) => Math.round(channel + (255 - channel) * amount).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The link the button opens, or null when the target isn't usable. Only web links, mailto, tel and
 * WhatsApp's wa.me links are made, so a pasted value can never become javascript: or data:.
 */
export function buildEmailButtonHref(kind: EmailButtonKind, target: string, extra = ""): string | null {
	const value = target.trim();
	const note = extra.trim();
	if (!value) return null;
	if (kind === "email") {
		if (!/^[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[^\s@<>()"',;:]+$/.test(value)) return null;
		return `mailto:${value}${note ? `?subject=${encodeURIComponent(note)}` : ""}`;
	}
	if (kind === "phone") {
		const digits = value.replace(/[\s().-]/g, "");
		if (!/^\+?\d{4,15}$/.test(digits)) return null;
		return `tel:${digits}`;
	}
	if (kind === "whatsapp") {
		const digits = value.replace(/[\s().+-]/g, "");
		if (!/^\d{7,15}$/.test(digits)) return null;
		return `https://wa.me/${digits}${note ? `?text=${encodeURIComponent(note)}` : ""}`;
	}
	if (/\s/.test(value)) return null;
	const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
	try {
		const url = new URL(withScheme);
		if (url.protocol !== "https:" && url.protocol !== "http:") return null;
		if (!url.hostname.includes(".") && url.hostname !== "localhost") return null;
		return url.toString();
	} catch {
		return null;
	}
}

/** A sensible label for a kind, used until the person types their own. */
export function defaultEmailButtonLabel(kind: EmailButtonKind): string {
	return { link: "Open link", email: "Email us", phone: "Call now", whatsapp: "Chat on WhatsApp" }[kind];
}

/** Clamp anything (e.g. remembered settings) to valid options. */
export function normalizeEmailButton(value: Partial<EmailButtonOptions> | null | undefined): EmailButtonOptions {
	const v = value ?? {};
	const pick = <T extends string>(list: T[], item: unknown, fallback: T): T => (list.includes(item as T) ? (item as T) : fallback);
	return {
		kind: pick(EMAIL_BUTTON_KINDS, v.kind, DEFAULT_EMAIL_BUTTON.kind),
		target: typeof v.target === "string" ? v.target.slice(0, 2000) : "",
		extra: typeof v.extra === "string" ? v.extra.slice(0, 500) : "",
		label: typeof v.label === "string" ? v.label.slice(0, EMAIL_BUTTON_LABEL_MAX) : "",
		variant: pick(EMAIL_BUTTON_VARIANTS, v.variant, DEFAULT_EMAIL_BUTTON.variant),
		color: safeColor(v.color, DEFAULT_EMAIL_BUTTON.color),
		textColor: v.textColor && HEX.test(v.textColor) ? v.textColor.toLowerCase() : null,
		size: pick(EMAIL_BUTTON_SIZES, v.size, DEFAULT_EMAIL_BUTTON.size),
		shape: pick(EMAIL_BUTTON_SHAPES, v.shape, DEFAULT_EMAIL_BUTTON.shape),
		align: pick(EMAIL_BUTTON_ALIGNS, v.align, DEFAULT_EMAIL_BUTTON.align),
		fullWidth: v.fullWidth === true,
		bold: v.bold !== false,
	};
}

/**
 * The button as an HTML fragment, or null when the link isn't valid. Every value is escaped here.
 * In text-only mail clients it reads as "Label (link)", from the composer's plain-text conversion.
 */
export function renderEmailButtonHtml(input: EmailButtonOptions): string | null {
	const options = normalizeEmailButton(input);
	const href = buildEmailButtonHref(options.kind, options.target, options.extra);
	if (!href) return null;
	const label = escapeHtml((options.label.trim() || defaultEmailButtonLabel(options.kind)).slice(0, EMAIL_BUTTON_LABEL_MAX));
	const size = SIZES[options.size];
	const radius = RADIUS[options.shape];
	const color = options.color;
	const weight = options.bold ? "bold" : "normal";
	const link = escapeHtml(href);

	if (options.variant === "text") {
		const ink = safeColor(options.textColor, color);
		return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0;"><tr><td align="${options.align}" style="font-family:${FONT};font-size:${size.font}px;line-height:${size.line}px;"><a href="${link}" target="_blank" style="color:${ink};font-weight:${weight};text-decoration:underline;">${label} &rarr;</a></td></tr></table>`;
	}

	const background = options.variant === "filled" ? color : options.variant === "soft" ? tint(color, 0.86) : "#ffffff";
	const border = options.variant === "outline" ? color : background;
	const ink = safeColor(options.textColor, options.variant === "filled" ? buttonTextColorOn(color) : color);
	const borderWidth = options.variant === "outline" ? 2 : 1;
	// The border is drawn on the cell, so the link's padding shrinks by its width to keep sizes equal.
	const padY = size.padY - borderWidth + 1;
	const padX = size.padX - borderWidth + 1;
	const width = options.fullWidth ? ` width="100%"` : "";
	const display = options.fullWidth ? "block" : "inline-block";
	return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0;"><tr><td align="${options.align}">` +
		`<table role="presentation"${width} cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;${options.fullWidth ? "width:100%;" : ""}"><tr>` +
		`<td align="center" bgcolor="${background}" style="border-radius:${radius}px;background-color:${background};border:${borderWidth}px solid ${border};">` +
		`<a href="${link}" target="_blank" style="display:${display};padding:${padY}px ${padX}px;font-family:${FONT};font-size:${size.font}px;line-height:${size.line}px;font-weight:${weight};color:${ink};text-decoration:none;border-radius:${radius}px;text-align:center;">${label}</a>` +
		`</td></tr></table></td></tr></table>`;
}
