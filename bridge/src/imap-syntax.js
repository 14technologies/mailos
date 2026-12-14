// IMAP command syntax: reading commands (with literals) off the wire, tokenizing
// them, and the small grammars inside (sequence sets, FETCH items, SEARCH keys).

/**
 * Splits the byte stream into complete commands. A command may carry literals
 * ({n} or {n+}); the literal bytes are kept inline after "{n}\r\n" so the
 * tokenizer can read them back. `onContinue` is asked to send "+ ..." for
 * synchronizing literals; `maxLiteral(command so far)` bounds their size.
 */
export class CommandReader {
	constructor({ onCommand, onContinue, onTooBig, maxLine = 64 * 1024, maxLiteral = () => 64 * 1024 }) {
		Object.assign(this, { onCommand, onContinue, onTooBig, maxLine, maxLiteral });
		this.buffer = "";
		this.command = "";
		this.need = 0;
		this.skip = 0;
		this.literals = 0; // lines (one per literal, plus the last) in the current command
	}

	/** Feeds bytes; returns false if the connection must be closed. */
	push(chunk) {
		this.buffer += chunk.toString("latin1");
		for (;;) {
			if (this.skip) {
				const n = Math.min(this.skip, this.buffer.length);
				this.buffer = this.buffer.slice(n);
				this.skip -= n;
				if (this.skip) return true;
			}
			if (this.need) {
				const n = Math.min(this.need, this.buffer.length);
				this.command += this.buffer.slice(0, n);
				this.buffer = this.buffer.slice(n);
				this.need -= n;
				if (this.need) return true;
			}
			const index = this.buffer.indexOf("\n");
			if (index < 0) return this.buffer.length <= this.maxLine;
			const line = this.buffer.slice(0, index).replace(/\r$/, "");
			this.buffer = this.buffer.slice(index + 1);
			if (line.length > this.maxLine || ++this.literals > 64) return false;
			const literal = line.match(/\{(\d+)(\+)?\}$/);
			if (literal) {
				const size = Number(literal[1]);
				const sofar = this.command + line;
				if (size > this.maxLiteral(sofar)) {
					this.command = "";
					this.literals = 0;
					if (literal[2]) return false; // the client sends it anyway; give up on this connection
					this.onTooBig(sofar);
					continue;
				}
				this.command = `${sofar}\r\n`;
				this.need = size;
				if (!literal[2]) this.onContinue();
				continue;
			}
			const command = this.command + line;
			this.command = "";
			this.literals = 0;
			this.onCommand(command);
		}
	}
}

/** A quoted or literal string token (atoms are plain JS strings). */
export class IString {
	constructor(value) {
		this.value = value;
	}
}

/** Text of an atom or string token. */
export const text = (token) => (token instanceof IString ? token.value : token == null ? null : String(token));

/** Tokens of a command (after the tag): atoms, IStrings and nested arrays for lists. */
export function tokenize(input) {
	let i = 0;
	const s = input;
	function list(closing) {
		const out = [];
		for (;;) {
			while (s[i] === " ") i++;
			if (i >= s.length) {
				if (closing) throw new SyntaxError("Unterminated list");
				return out;
			}
			const c = s[i];
			if (c === ")") {
				if (!closing) throw new SyntaxError("Unexpected )");
				i++;
				return out;
			}
			if (c === "(") {
				i++;
				out.push(list(true));
			} else if (c === '"') {
				let j = i + 1;
				let value = "";
				while (j < s.length && s[j] !== '"') {
					if (s[j] === "\\") j++;
					value += s[j++];
				}
				if (j >= s.length) throw new SyntaxError("Unterminated string");
				i = j + 1;
				out.push(new IString(value));
			} else if (c === "{") {
				const m = /^\{(\d+)\+?\}\r\n/.exec(s.slice(i, i + 32));
				if (!m) throw new SyntaxError("Bad literal");
				const start = i + m[0].length;
				out.push(new IString(s.slice(start, start + Number(m[1]))));
				i = start + Number(m[1]);
			} else {
				let j = i;
				while (j < s.length && s[j] !== " " && s[j] !== "(" && s[j] !== ")") {
					if (s[j] === "[") {
						const close = s.indexOf("]", j);
						if (close < 0) throw new SyntaxError("Unterminated [");
						j = close;
					}
					j++;
				}
				out.push(s.slice(i, j));
				i = j;
			}
		}
	}
	return list(false);
}

/**
 * A sequence set ("1:3,5,7:*") as a membership test. `max` is the value of "*"
 * (the highest sequence number or UID); in a range "*" still counts when the
 * other end is beyond it, so "UID 90:*" matches the last message even if its
 * UID is lower than 90.
 */
export function parseSequenceSet(value, max) {
	const ranges = [];
	for (const part of String(value).split(",")) {
		const [a, b = a] = part.split(":");
		const num = (x) => {
			if (x === "*") return max;
			if (!/^\d+$/.test(x)) throw new SyntaxError(`Bad sequence set ${value}`);
			return Number(x);
		};
		const lo = num(a);
		const hi = num(b);
		ranges.push([Math.min(lo, hi), Math.max(lo, hi)]);
	}
	if (!ranges.length) throw new SyntaxError("Empty sequence set");
	return (n) => ranges.some(([lo, hi]) => n >= lo && n <= hi);
}

export const isSequenceSet = (token) => typeof token === "string" && /^(\d+|\*)(:(\d+|\*))?(,(\d+|\*)(:(\d+|\*))?)*$/.test(token);

const MACROS = {
	ALL: ["FLAGS", "INTERNALDATE", "RFC822.SIZE", "ENVELOPE"],
	FAST: ["FLAGS", "INTERNALDATE", "RFC822.SIZE"],
	FULL: ["FLAGS", "INTERNALDATE", "RFC822.SIZE", "ENVELOPE", "BODY"],
};

/**
 * FETCH items: [{ name, section?, partial?, peek?, label }]. `label` is how the
 * item is named in the response (BODY.PEEK[x] answers as BODY[x]).
 */
export function parseFetchItems(token) {
	const raw = Array.isArray(token) ? token : [token];
	const names = raw.flatMap((item) => {
		const upper = text(item).toUpperCase();
		return MACROS[upper] ?? [text(item)];
	});
	return names.map((name) => {
		const m = /^(BODY|BODY\.PEEK)\[([^\]]*)\](?:<(\d+)(?:\.(\d+))?>)?$/i.exec(name);
		if (!m) {
			const upper = name.toUpperCase();
			if (!["FLAGS", "UID", "INTERNALDATE", "RFC822.SIZE", "ENVELOPE", "BODYSTRUCTURE", "BODY", "RFC822", "RFC822.HEADER", "RFC822.TEXT"].includes(upper)) throw new SyntaxError(`Unknown FETCH item ${name}`);
			return { name: upper };
		}
		const kind = m[1].toUpperCase();
		const section = parseSection(m[2]);
		const partial = m[3] !== undefined ? { start: Number(m[3]), length: m[4] !== undefined ? Number(m[4]) : null } : null;
		return { name: "BODY", section, partial, peek: kind.endsWith(".PEEK"), label: `BODY[${m[2]}]` };
	});
}

/** "1.2.HEADER.FIELDS (A B)" -> { path: [1, 2], text: "HEADER.FIELDS", fields: ["A", "B"] }. */
export function parseSection(value) {
	const s = value.trim();
	const m = /^((?:\d+\.)*\d+)?\.?([A-Za-z.]*)\s*(?:\((.*)\))?$/.exec(s);
	if (!m) throw new SyntaxError(`Bad section ${value}`);
	const path = m[1] ? m[1].split(".").map(Number) : [];
	const kind = (m[2] ?? "").toUpperCase();
	if (kind && !["HEADER", "HEADER.FIELDS", "HEADER.FIELDS.NOT", "TEXT", "MIME"].includes(kind)) throw new SyntaxError(`Bad section ${value}`);
	if (kind === "MIME" && !path.length) throw new SyntaxError("MIME needs a part number");
	const fields = m[3] ? tokenize(m[3]).map(text) : [];
	return { path, text: kind, fields };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "14-Dec-2026" -> UTC midnight timestamp of that day. */
export function parseSearchDate(value) {
	const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(value);
	const month = m ? MONTHS.findIndex((name) => name.toLowerCase() === m[2].toLowerCase()) : -1;
	if (!m || month < 0) throw new SyntaxError(`Bad date ${value}`);
	return Date.UTC(Number(m[3]), month, Number(m[1]));
}

/** APPEND date-time "14-Dec-2026 10:00:00 +0100" -> Date. */
export function parseDateTime(value) {
	const m = /^\s?(\d{1,2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(value);
	const month = m ? MONTHS.findIndex((name) => name.toLowerCase() === m[2].toLowerCase()) : -1;
	if (!m || month < 0) throw new SyntaxError(`Bad date-time ${value}`);
	const offset = (m[7] === "-" ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9]));
	return new Date(Date.UTC(Number(m[3]), month, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6])) - offset * 60_000);
}

/** INTERNALDATE as IMAP writes it, in UTC. */
export function formatDateTime(date) {
	const d = new Date(date);
	const pad = (n) => String(n).padStart(2, "0");
	return `${pad(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} +0000`;
}

/**
 * SEARCH keys as a tree: { op: "and"|"or"|"not", items } or { key, value }.
 * Tokens are consumed from the array in place.
 */
export function parseSearch(tokens) {
	const items = [];
	while (tokens.length) items.push(searchKey(tokens));
	return { op: "and", items };
}

const NO_ARG = new Set(["ALL", "ANSWERED", "DELETED", "DRAFT", "FLAGGED", "NEW", "OLD", "RECENT", "SEEN", "UNANSWERED", "UNDELETED", "UNDRAFT", "UNFLAGGED", "UNSEEN"]);
const ONE_ARG = new Set(["BCC", "BEFORE", "BODY", "CC", "FROM", "KEYWORD", "LARGER", "ON", "SENTBEFORE", "SENTON", "SENTSINCE", "SINCE", "SMALLER", "SUBJECT", "TEXT", "TO", "UID", "UNKEYWORD"]);

function searchKey(tokens) {
	const token = tokens.shift();
	if (Array.isArray(token)) return parseSearch([...token]);
	if (token instanceof IString) throw new SyntaxError("Unexpected string in SEARCH");
	const key = String(token).toUpperCase();
	if (NO_ARG.has(key)) return { key };
	const need = (n) => {
		if (tokens.length < n) throw new SyntaxError(`${key} needs ${n} argument(s)`);
	};
	if (ONE_ARG.has(key)) {
		need(1);
		return { key, value: text(tokens.shift()) };
	}
	if (key === "HEADER") {
		need(2);
		return { key, field: text(tokens.shift()), value: text(tokens.shift()) };
	}
	if (key === "NOT") {
		need(1);
		return { op: "not", items: [searchKey(tokens)] };
	}
	if (key === "OR") {
		need(2);
		return { op: "or", items: [searchKey(tokens), searchKey(tokens)] };
	}
	if (isSequenceSet(key)) return { key: "SEQ", value: key };
	throw new SyntaxError(`Unsupported SEARCH key ${key}`);
}
