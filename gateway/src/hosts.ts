// Which MailOS server a person means, and whether it is safe for the gateway to talk to it.

const BLOCKED_SUFFIXES = [".local", ".localhost", ".internal", ".intranet", ".lan", ".home", ".corp", ".test", ".example", ".invalid", ".onion"];

/** A public DNS name the gateway may contact over HTTPS on port 443. No IP addresses, ports, or private names. */
export function isSafePublicHost(host: string): boolean {
	if (!host || host.length > 253 || host !== host.toLowerCase()) return false;
	if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) return false;
	const labels = host.split(".");
	if (/^\d+$/.test(labels[labels.length - 1])) return false; // 1.2.3.4 and 12345678 style addresses
	if (!/[a-z]/.test(labels[labels.length - 1])) return false;
	return !BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * Turns what a person typed (an email address, a domain, a pasted link) into the MailOS hosts to try, best
 * first. An email address points at mail.<its domain> first, as MailOS is usually served there.
 */
export function mailosHostCandidates(input: string, gatewayHost: string): string[] {
	let text = input.trim().toLowerCase();
	if (!text || text.length > 300) return [];
	const isEmail = text.includes("@") && !/^[a-z]+:\/\//.test(text);
	if (isEmail) text = text.slice(text.lastIndexOf("@") + 1);
	text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/[/?#].*$/, "").replace(/\.+$/, "");
	if (text.includes("@") || text.includes(":") || text.includes(" ")) return [];
	if (!isSafePublicHost(text) || text === gatewayHost || text.endsWith(`.${gatewayHost}`)) return [];
	const mail = text.startsWith("mail.") ? null : `mail.${text}`;
	const ordered = isEmail ? [mail, text] : [text, mail];
	return [...new Set(ordered.filter((host): host is string => !!host && isSafePublicHost(host) && host !== gatewayHost))];
}
