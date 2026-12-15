// Just enough MIME for IMAP: split a raw message into its part tree, answer
// BODY[section] byte ranges, and build ENVELOPE and BODYSTRUCTURE.
// Messages are handled as "binary strings" (latin1, one char per byte) so string
// offsets are byte offsets and nothing is re-encoded on the way to the client.

/** Raw bytes with CRLF line endings, as a binary string. */
export function toCrlf(buffer) {
	return buffer.toString("latin1").replace(/\r?\n/g, "\r\n");
}

/** Offset of the blank line ending the header block at `start`, or -1. */
function headerEnd(text, start, end) {
	if (text.startsWith("\r\n", start)) return start;
	const i = text.indexOf("\r\n\r\n", start);
	return i < 0 || i + 2 > end ? -1 : i + 2;
}

/** Unfolded [name, value] pairs of a header block. */
export function parseHeaderBlock(block) {
	const out = [];
	for (const line of block.replace(/\r\n(?=[ \t])/g, "").split("\r\n")) {
		const i = line.indexOf(":");
		if (i > 0) out.push([line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim()]);
	}
	return out;
}

const header = (headers, name) => headers.find(([n]) => n === name)?.[1] ?? null;

/** `type/subtype; a=b; c="d"` -> { type, subtype, params: [[name, value]] } (names lower-case). */
export function parseContentType(value, fallback = "text/plain") {
	const [main, params] = splitParams(value ?? fallback);
	let [type, subtype] = main.toLowerCase().split("/").map((s) => s.trim());
	if (!type || !subtype) [type, subtype] = fallback.split("/");
	return { type, subtype, params };
}

/** Value and parameters of a structured header (Content-Type, Content-Disposition). */
export function splitParams(value) {
	const parts = [];
	let current = "";
	let quoted = false;
	for (let i = 0; i < value.length; i++) {
		const c = value[i];
		if (c === '"' && value[i - 1] !== "\\") quoted = !quoted;
		if (c === ";" && !quoted) {
			parts.push(current);
			current = "";
		} else current += c;
	}
	parts.push(current);
	const params = [];
	for (const part of parts.slice(1)) {
		const i = part.indexOf("=");
		if (i < 0) continue;
		const name = part.slice(0, i).trim().toLowerCase();
		let v = part.slice(i + 1).trim();
		if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\(.)/g, "$1");
		if (name) params.push([name, v]);
	}
	return [parts[0].replace(/\([^)]*\)/g, "").trim(), params];
}

/**
 * The part tree of the bytes text[start, end): { start, bodyStart, end, headers,
 * type, subtype, params, children?, message? }. `message` is the encapsulated
 * message of a message/rfc822 part.
 */
export function parsePart(text, start = 0, end = text.length, defaultType = "text/plain", depth = 0) {
	const he = headerEnd(text, start, end);
	const bodyStart = he < 0 ? end : he + 2;
	const headers = parseHeaderBlock(text.slice(start, he < 0 ? end : he));
	const { type, subtype, params } = parseContentType(header(headers, "content-type"), defaultType);
	const node = { start, bodyStart, end, headers, type, subtype, params };
	if (depth > 20) return node;
	if (type === "multipart") {
		const boundary = params.find(([n]) => n === "boundary")?.[1];
		if (boundary) node.children = splitMultipart(text, bodyStart, end, boundary).map(([s, e]) => parsePart(text, s, e, subtype === "digest" ? "message/rfc822" : "text/plain", depth + 1));
		if (!node.children?.length) node.children = [parsePart(text, bodyStart, bodyStart, "text/plain", depth + 1)];
	} else if (type === "message" && subtype === "rfc822") {
		node.message = parsePart(text, bodyStart, end, "text/plain", depth + 1);
	}
	return node;
}

function splitMultipart(text, start, end, boundary) {
	const delimiter = `--${boundary}`;
	const ranges = [];
	let partStart = -1;
	let pos = start;
	while (pos <= end) {
		let lineEnd = text.indexOf("\r\n", pos);
		if (lineEnd < 0 || lineEnd > end) lineEnd = end;
		const line = text.slice(pos, lineEnd);
		if (line.startsWith(delimiter)) {
			const rest = line.slice(delimiter.length);
			const closing = rest.startsWith("--");
			if (closing || !rest.trim()) {
				// The CRLF before a delimiter belongs to the delimiter.
				if (partStart >= 0) ranges.push([partStart, Math.max(partStart, pos - 2)]);
				if (closing) return ranges;
				partStart = Math.min(lineEnd + 2, end);
			}
		}
		if (lineEnd >= end) break;
		pos = lineEnd + 2;
	}
	if (partStart >= 0) ranges.push([partStart, end]);
	return ranges;
}

// --- IMAP syntax ---------------------------------------------------------------

/** An IMAP string: quoted when safe, a literal otherwise (binary string in, binary string out). */
export function istr(value) {
	if (value == null) return "NIL";
	const s = String(value);
	if (s.length < 1024 && !/[\r\n"\\\x00\x80-\xff]/.test(s)) return `"${s}"`;
	return `{${s.length}}\r\n${s}`;
}

/** JavaScript (UTF-16) text as a binary string of its UTF-8 bytes. */
export function utf8(value) {
	return Buffer.from(String(value), "utf8").toString("latin1");
}

const istrUpper = (value) => (value == null ? "NIL" : istr(value.toUpperCase()));
const paramList = (params) => (params.length ? `(${params.map(([n, v]) => `${istr(n.toUpperCase())} ${istr(v)}`).join(" ")})` : "NIL");

/** RFC 5322 address list -> IMAP address list. Encoded words are passed through for the client to decode. */
export function addressList(value) {
	if (!value) return "NIL";
	const out = [];
	for (const item of parseAddresses(value)) {
		if (item.group !== undefined) {
			out.push(`(NIL NIL ${istr(item.group)} NIL)`);
			for (const a of item.members) out.push(address(a));
			out.push("(NIL NIL NIL NIL)");
		} else out.push(address(item));
	}
	return out.length ? `(${out.join("")})` : "NIL";
}

function address({ name, email }) {
	const at = email.lastIndexOf("@");
	const mailbox = at < 0 ? email : email.slice(0, at);
	const host = at < 0 ? null : email.slice(at + 1);
	return `(${name ? istr(name) : "NIL"} NIL ${istr(mailbox || null)} ${host === null ? "NIL" : istr(host)})`;
}

/** [{ name, email }] or { group, members } entries of an address header. */
export function parseAddresses(value) {
	const tokens = [];
	let i = 0;
	const s = String(value);
	while (i < s.length) {
		const c = s[i];
		if (c === '"') {
			let j = i + 1;
			let out = "";
			while (j < s.length && s[j] !== '"') {
				if (s[j] === "\\" && j + 1 < s.length) j++;
				out += s[j++];
			}
			tokens.push({ t: "word", v: out, quoted: true });
			i = j + 1;
		} else if (c === "(") {
			let depth = 1;
			i++;
			while (i < s.length && depth) {
				if (s[i] === "\\") i++;
				else if (s[i] === "(") depth++;
				else if (s[i] === ")") depth--;
				i++;
			}
		} else if ("<>,:;@".includes(c)) {
			tokens.push({ t: c });
			i++;
		} else if (/\s/.test(c)) i++;
		else {
			let j = i;
			while (j < s.length && !/[\s"(<>,:;@]/.test(s[j])) j++;
			tokens.push({ t: "word", v: s.slice(i, j) });
			i = j;
		}
	}

	const result = [];
	let group = null;
	let phrase = [];
	let addr = null;
	let bare = "";
	const flush = () => {
		let entry = null;
		if (addr !== null) entry = { name: phrase.join(" ") || null, email: addr };
		else if (bare) entry = { name: null, email: bare };
		if (entry) (group ? group.members : result).push(entry);
		phrase = [];
		addr = null;
		bare = "";
	};
	for (let k = 0; k < tokens.length; k++) {
		const tok = tokens[k];
		if (tok.t === "<") {
			let email = "";
			k++;
			for (; k < tokens.length && tokens[k].t !== ">"; k++) email += tokens[k].t === "word" ? tokens[k].v : tokens[k].t;
			addr = email;
		} else if (tok.t === ",") flush();
		else if (tok.t === ":" && !group && addr === null) {
			group = { group: phrase.join(" ") || bare, members: [] };
			phrase = [];
			bare = "";
		} else if (tok.t === ";" && group) {
			flush();
			result.push(group);
			group = null;
		} else if (tok.t === "@") bare += "@";
		else if (tok.t === "word") {
			phrase.push(tok.v);
			bare += tok.v;
		}
	}
	flush();
	if (group) result.push(group);
	return result;
}

export function envelope(node) {
	const h = (name) => header(node.headers, name);
	const from = addressList(h("from"));
	return `(${[
		istr(h("date")),
		istr(h("subject")),
		from,
		h("sender") ? addressList(h("sender")) : from,
		h("reply-to") ? addressList(h("reply-to")) : from,
		addressList(h("to")),
		addressList(h("cc")),
		addressList(h("bcc")),
		istr(h("in-reply-to")),
		istr(h("message-id")),
	].join(" ")})`;
}

function countLines(text, start, end) {
	if (end <= start) return 0;
	let n = 0;
	for (let i = text.indexOf("\r\n", start); i >= 0 && i < end; i = text.indexOf("\r\n", i + 2)) n++;
	return text.endsWith("\r\n", end) ? n : n + 1;
}

/** BODYSTRUCTURE (extensible = true) or BODY. */
export function bodyStructure(text, node, extensible = true) {
	const h = (name) => header(node.headers, name);
	const disposition = () => {
		const value = h("content-disposition");
		if (!value) return "NIL";
		const [kind, params] = splitParams(value);
		return `(${istrUpper(kind || "attachment")} ${paramList(params)})`;
	};
	const language = () => istr(h("content-language"));
	const location = () => istr(h("content-location"));
	if (node.children) {
		const kids = node.children.map((child) => bodyStructure(text, child, extensible)).join("");
		const ext = extensible ? ` ${paramList(node.params)} ${disposition()} ${language()} ${location()}` : "";
		return `(${kids} ${istrUpper(node.subtype)}${ext})`;
	}
	const size = node.end - node.bodyStart;
	const params = node.type === "text" && !node.params.some(([n]) => n === "charset") ? [["charset", "us-ascii"], ...node.params] : node.params;
	const fields = [
		istrUpper(node.type),
		istrUpper(node.subtype),
		paramList(params),
		istr(h("content-id")),
		istr(h("content-description")),
		istrUpper(h("content-transfer-encoding") ?? "7BIT"),
		String(size),
	];
	if (node.type === "text") fields.push(String(countLines(text, node.bodyStart, node.end)));
	if (node.message) fields.push(envelope(node.message), bodyStructure(text, node.message, extensible), String(countLines(text, node.bodyStart, node.end)));
	if (extensible) fields.push(istr(h("content-md5")), disposition(), language(), location());
	return `(${fields.join(" ")})`;
}

/** Facts about a message that never change, worth caching: size, header block, ENVELOPE, BODYSTRUCTURE. */
export function describe(text) {
	const root = parsePart(text);
	return {
		size: text.length,
		header: text.slice(0, root.bodyStart),
		envelope: envelope(root),
		bodystructure: bodyStructure(text, root, true),
		body: bodyStructure(text, root, false),
	};
}

/** Selected header fields (or all but them), in message order, ending with the blank line. */
export function headerFields(block, names, not) {
	const wanted = new Set(names.map((n) => n.toLowerCase()));
	const lines = block.replace(/\r\n$/, "").split("\r\n");
	const keep = [];
	let current = null;
	for (const line of lines) {
		if (/^[ \t]/.test(line) && current) {
			current.push(line);
			continue;
		}
		const name = line.slice(0, Math.max(line.indexOf(":"), 0)).trim().toLowerCase();
		current = [line];
		const match = name && wanted.has(name);
		if (name && match !== not) keep.push(current);
	}
	const out = keep.map((field) => field.join("\r\n")).filter(Boolean);
	return out.length ? `${out.join("\r\n")}\r\n\r\n` : "\r\n";
}

/**
 * The bytes of a BODY[section]: section is { path: number[], text: "" | "HEADER" |
 * "HEADER.FIELDS" | "HEADER.FIELDS.NOT" | "TEXT" | "MIME", fields: string[] }.
 * Returns null for a section that does not exist.
 */
export function sectionBytes(text, root, section) {
	let ctx = root;
	let part = root;
	for (let k = 0; k < section.path.length; k++) {
		const n = section.path[k];
		if (ctx.children) part = ctx.children[n - 1];
		else if (n === 1 && (ctx === root || ctx.isMessage)) part = ctx;
		else return null;
		if (!part) return null;
		if (k < section.path.length - 1) {
			if (part.message) ctx = Object.assign(part.message, { isMessage: true });
			else if (part.children) ctx = part;
			else return null;
		}
	}
	const kind = section.text ?? "";
	if (!section.path.length) {
		if (!kind) return text;
	} else if (!kind) {
		return text.slice(part.bodyStart, part.end);
	} else if (kind === "MIME") {
		return text.slice(part.start, part.bodyStart);
	}
	const msg = section.path.length ? (part.message ?? (part === root ? root : null)) : root;
	if (!msg) return null;
	if (kind === "HEADER") return text.slice(msg.start, msg.bodyStart);
	if (kind === "TEXT") return text.slice(msg.bodyStart, msg.end);
	if (kind === "HEADER.FIELDS" || kind === "HEADER.FIELDS.NOT") return headerFields(text.slice(msg.start, msg.bodyStart), section.fields ?? [], kind === "HEADER.FIELDS.NOT");
	return null;
}

// --- modified UTF-7 mailbox names (RFC 3501 §5.1.3) -----------------------------

export function encodeMailboxName(name) {
	let out = "";
	let pending = "";
	const flush = () => {
		if (!pending) return;
		const bytes = Buffer.alloc(pending.length * 2);
		for (let i = 0; i < pending.length; i++) bytes.writeUInt16BE(pending.charCodeAt(i), i * 2);
		out += `&${bytes.toString("base64").replace(/=+$/, "").replace(/\//g, ",")}-`;
		pending = "";
	};
	for (const c of name) {
		const code = c.charCodeAt(0);
		if (code >= 0x20 && code <= 0x7e && c.length === 1) {
			flush();
			out += c === "&" ? "&-" : c;
		} else pending += c;
	}
	flush();
	return out;
}

export function decodeMailboxName(name) {
	return name.replace(/&([^-]*)-/g, (_, b64) => {
		if (!b64) return "&";
		const bytes = Buffer.from(b64.replace(/,/g, "/"), "base64");
		let out = "";
		for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode(bytes.readUInt16BE(i));
		return out;
	});
}
