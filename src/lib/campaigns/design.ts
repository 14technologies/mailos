/**
 * Designed campaign emails: the company logo, a heading, the message, a button and a footer, laid out
 * the way email clients expect (nested tables, inline styles, a card up to 600 px wide that shrinks to fit
 * any screen without needing media queries, a fixed 600 px table for Outlook and a button Outlook draws). Shared by the browser (preview) and the server (sending).
 */

export type CampaignDesign = {
	/** "plain" sends the message as simple text-style HTML, like a personal email. */
	style: "plain" | "designed";
	/** Show the company logo set in Admin → Branding → Email. */
	logo: boolean;
	/** Large heading above the message. Merge fields allowed. */
	heading: string;
	/** Inbox preview text shown after the subject. Merge fields allowed. */
	preheader: string;
	/** Button label and link; the button is left out when either is empty or the link isn't http(s) or mailto. */
	buttonText: string;
	buttonUrl: string;
	/** Button colour, #rrggbb. */
	accent: string;
	/** Company name and postal address, shown small under the card. */
	footer: string;
};

export const DESIGN_LIMITS = { heading: 200, preheader: 200, buttonText: 60, buttonUrl: 2000, footer: 500 } as const;

export const DEFAULT_DESIGN: CampaignDesign = {
	style: "plain",
	logo: true,
	heading: "",
	preheader: "",
	buttonText: "",
	buttonUrl: "",
	accent: "#111111",
	footer: "",
};

const HEX = /^#[0-9a-f]{6}$/i;

export function normalizeDesign(value: unknown): CampaignDesign {
	const v = (value && typeof value === "object" ? value : {}) as Partial<Record<keyof CampaignDesign, unknown>>;
	const text = (field: keyof typeof DESIGN_LIMITS) => (typeof v[field] === "string" ? (v[field] as string).slice(0, DESIGN_LIMITS[field]) : "");
	return {
		style: v.style === "designed" ? "designed" : "plain",
		logo: v.logo !== false,
		heading: text("heading"),
		preheader: text("preheader"),
		buttonText: text("buttonText"),
		buttonUrl: text("buttonUrl").trim(),
		accent: typeof v.accent === "string" && HEX.test(v.accent) ? v.accent.toLowerCase() : DEFAULT_DESIGN.accent,
		footer: text("footer"),
	};
}

export function escapeHtml(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** A link a button may point at: http(s) or mailto only, so a merged cell can't smuggle in javascript:. */
export function safeButtonUrl(value: string): string | null {
	const url = value.trim();
	if (!url || /\s/.test(url)) return null;
	if (/^mailto:[^\s@]+@[^\s@]+$/i.test(url)) return url;
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
	} catch {
		return null;
	}
}

/** Black or white text, whichever reads better on the button colour. */
export function textColorOn(hex: string): string {
	const c = HEX.test(hex) ? hex : DEFAULT_DESIGN.accent;
	const [r, g, b] = [1, 3, 5].map((i) => {
		const channel = parseInt(c.slice(i, i + 2), 16) / 255;
		return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
	});
	const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
	return (luminance + 0.05) / 0.05 > 1.05 / (luminance + 0.05) ? "#111111" : "#ffffff";
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export type DesignedParts = {
	subject: string;
	/** Message HTML: paragraphs from textToHtml. */
	bodyHtml: string;
	heading: string;
	preheader: string;
	buttonText: string;
	buttonUrl: string | null;
	accent: string;
	footer: string;
	logoUrl: string | null;
	logoAlt: string;
	unsubscribeUrl: string | null;
	unsubscribeLabel: string;
};

/** The whole HTML document for a designed email. Every value is escaped here except bodyHtml. */
export function renderDesignedHtml(parts: DesignedParts): string {
	const accent = HEX.test(parts.accent) ? parts.accent : DEFAULT_DESIGN.accent;
	const onAccent = textColorOn(accent);
	const bodyHtml = parts.bodyHtml
		.replace(/<p style="margin:0 0 1em">/g, `<p style="margin:0 0 16px;font-family:${FONT};font-size:16px;line-height:26px;color:#3f3f46;">`)
		.replace(/<a href=/g, `<a style="color:#111111;text-decoration:underline;" href=`);
	const rows: string[] = [];
	if (parts.logoUrl) {
		rows.push(`<tr><td class="mos-pad" style="padding:32px 40px 0 40px;"><img src="${escapeHtml(parts.logoUrl)}" alt="${escapeHtml(parts.logoAlt)}" width="160" style="display:block;width:160px;max-width:160px;height:auto;border:0;outline:none;text-decoration:none;"></td></tr>`);
	}
	if (parts.heading.trim()) {
		rows.push(`<tr><td class="mos-pad" style="padding:${parts.logoUrl ? 28 : 36}px 40px 0 40px;"><h1 style="margin:0;font-family:${FONT};font-size:26px;line-height:34px;font-weight:700;letter-spacing:-0.3px;color:#111111;">${escapeHtml(parts.heading.trim())}</h1></td></tr>`);
	}
	rows.push(`<tr><td class="mos-pad" style="padding:${rows.length ? 20 : 36}px 40px 4px 40px;font-family:${FONT};font-size:16px;line-height:26px;color:#3f3f46;">${bodyHtml}</td></tr>`);
	if (parts.buttonUrl && parts.buttonText.trim()) {
		const href = escapeHtml(parts.buttonUrl);
		const label = escapeHtml(parts.buttonText.trim());
		rows.push(`<tr><td class="mos-pad" style="padding:12px 40px 4px 40px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="${accent}" style="border-radius:8px;background-color:${accent};">
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${href}" style="height:48px;v-text-anchor:middle;width:240px;" arcsize="17%" stroke="f" fillcolor="${accent}"><center style="color:${onAccent};font-family:Arial,sans-serif;font-size:16px;font-weight:bold;">${label}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a href="${href}" target="_blank" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:600;color:${onAccent};text-decoration:none;border-radius:8px;background-color:${accent};">${label}</a><!--<![endif]-->
</td></tr></table></td></tr>`);
	}
	rows.push(`<tr><td style="height:36px;line-height:36px;font-size:0;">&nbsp;</td></tr>`);

	const footerLines: string[] = [];
	if (parts.footer.trim()) footerLines.push(escapeHtml(parts.footer.trim()).replace(/\r?\n/g, "<br>"));
	if (parts.unsubscribeUrl) {
		footerLines.push(`<a href="${escapeHtml(parts.unsubscribeUrl)}" target="_blank" style="color:#71717a;text-decoration:underline;">${escapeHtml(parts.unsubscribeLabel)}</a>`);
	}
	// Padding after the preheader stops clients from filling the inbox preview with the email's first words.
	const preheader = parts.preheader.trim()
		? `<div style="display:none;max-height:0;max-width:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#f4f4f5;opacity:0;">${escapeHtml(parts.preheader.trim())}${"&#8199;&#65279;&#847; ".repeat(40)}</div>`
		: "";

	return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(parts.subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
body{margin:0!important;padding:0!important;width:100%!important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
table,td{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt;}
img{-ms-interpolation-mode:bicubic;}
@media only screen and (max-width:620px){.mos-card{width:100%!important;}.mos-pad{padding-left:24px!important;padding-right:24px!important;}}
</style>
</head>
<body style="margin:0;padding:0;background-color:#f4f4f5;">
${preheader}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f5;">
<tr><td align="center" style="padding:32px 12px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td><![endif]-->
<table role="presentation" class="mos-card" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:12px;">
${rows.join("\n")}
</table>
${footerLines.length ? `<table role="presentation" class="mos-card" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
<tr><td class="mos-pad" align="center" style="padding:20px 40px 0 40px;font-family:${FONT};font-size:12px;line-height:18px;color:#71717a;">${footerLines.join("<br><br>")}</td></tr>
</table>` : ""}
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}
