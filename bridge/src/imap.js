// IMAP4rev1 (RFC 3501) over the MailOS JMAP API, with LITERAL+, SASL-IR, ID,
// IDLE, NAMESPACE, UIDPLUS, MOVE, SPECIAL-USE, UNSELECT and CHILDREN.
//
// MailOS keeps each message in exactly one place (a system mailbox such as
// Inbox or Sent, or one user folder), so IMAP folders map to the JMAP Mailboxes
// under the logged-in address, COPY moves (there is no second copy to make),
// and APPEND only stores drafts. UIDs live in the bridge's SQLite store.
import net from "node:net";
import tls from "node:tls";
import { once } from "node:events";
import { JmapError } from "./jmap.js";
import {
	CommandReader,
	IString,
	formatDateTime,
	isSequenceSet,
	parseDateTime,
	parseFetchItems,
	parseSearch,
	parseSearchDate,
	parseSequenceSet,
	text,
	tokenize,
} from "./imap-syntax.js";
import { decodeMailboxName, describe, encodeMailboxName, headerFields, istr, parseHeaderBlock, parsePart, sectionBytes, toCrlf } from "./mime.js";

const ROLE_ORDER = ["inbox", "drafts", "sent", "archive", "junk", "trash"];
const SPECIAL_USE = { drafts: "\\Drafts", sent: "\\Sent", archive: "\\Archive", junk: "\\Junk", trash: "\\Trash" };
const KEYWORD_FLAG = { $seen: "\\Seen", $flagged: "\\Flagged", $answered: "\\Answered", $draft: "\\Draft" };
/** Flags MailOS stores itself; every other flag is kept by the bridge. */
const SERVER_FLAGS = { "\\Seen": "$seen", "\\Flagged": "$flagged" };
const SYSTEM_FLAGS = ["\\Seen", "\\Answered", "\\Flagged", "\\Deleted", "\\Draft", "\\Recent"];
const EMAIL_PROPS = ["blobId", "mailboxIds", "keywords", "receivedAt", "size"];
const TEXT_KEYS = { FROM: "from", TO: "to", CC: "cc", BCC: "bcc", SUBJECT: "subject", BODY: "body", TEXT: "text" };
const STALE_MS = 15_000;

/** Raw messages recently downloaded, shared by all connections (bounded by bytes). */
class RawCache {
	constructor(limit = 64 * 1024 * 1024) {
		this.limit = limit;
		this.size = 0;
		this.map = new Map();
	}
	get(id) {
		const value = this.map.get(id);
		if (value !== undefined) {
			this.map.delete(id);
			this.map.set(id, value);
		}
		return value;
	}
	set(id, value) {
		if (value.length > this.limit / 4) return;
		if (this.map.has(id)) this.size -= this.map.get(id).length;
		this.map.set(id, value);
		this.size += value.length;
		for (const [key, old] of this.map) {
			if (this.size <= this.limit) break;
			this.map.delete(key);
			this.size -= old.length;
		}
	}
}

/** Sorted numbers as a compact IMAP set: 1,2,3,5 -> "1:3,5". */
export function compactSet(numbers) {
	const out = [];
	for (let i = 0; i < numbers.length; i++) {
		let j = i;
		while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] + 1) j++;
		out.push(j > i ? `${numbers[i]}:${numbers[j]}` : String(numbers[i]));
		i = j;
	}
	return out.join(",");
}

const normalizeFlag = (flag) => SYSTEM_FLAGS.find((f) => f.toLowerCase() === flag.toLowerCase()) ?? flag;
const fromUtf8 = (binary) => Buffer.from(binary ?? "", "latin1").toString("utf8");

class ImapError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status; // "NO" or "BAD"
	}
}
const no = (message) => new ImapError("NO", message);
const bad = (message) => new ImapError("BAD", message);

export function createImapHandler({ authenticate, store, tlsOptions = null, implicitTls = false, log = () => {}, idlePollMs = 20_000, maxMessages = 10_000, maxAppend = 10 * 1024 * 1024 }) {
	const raws = new RawCache();

	return function handle(rawSocket) {
		let socket = rawSocket;
		let secure = implicitTls;
		let state = "notauth"; // notauth | auth | selected | logout
		let auth = null; // { address, client, mailbox }
		let sel = null; // selected mailbox, see select()
		let folderCache = null;
		let authFailures = 0;
		let pendingAuth = null; // tag waiting for an AUTHENTICATE continuation
		let idle = null;
		let chain = Promise.resolve();

		const write = (data) => socket.write(Buffer.from(data, "latin1"));
		const send = async (data) => {
			if (!socket.write(Buffer.from(data, "latin1")) && !socket.destroyed) await Promise.race([once(socket, "drain"), once(socket, "close")]);
		};
		const untagged = (line) => write(`* ${line}\r\n`);
		const close = () => {
			state = "logout";
			stopIdle();
			socket.end();
		};

		socket.setTimeout(31 * 60 * 1000, () => {
			if (state !== "logout") untagged("BYE Autologout; idle for too long");
			close();
		});
		socket.on("error", () => socket.destroy());
		rawSocket.on("close", stopIdle);

		const reader = new CommandReader({
			onCommand: (line) => {
				chain = chain.then(() => run(line)).catch((error) => log("imap command failed", error?.message));
			},
			onContinue: () => write("+ Ready for literal data\r\n"),
			onTooBig: (line) => {
				const tag = line.split(" ")[0];
				chain = chain.then(() => write(`${tag} NO [TOOBIG] Message too large\r\n`));
			},
			maxLiteral: (line) => (/^\S+ APPEND /i.test(line) ? maxAppend : 64 * 1024),
		});
		const onData = (chunk) => {
			if (!reader.push(chunk)) {
				untagged("BYE Line too long");
				socket.destroy();
			}
		};
		socket.on("data", onData);
		untagged(`OK [CAPABILITY ${capabilities().join(" ")}] MailOS IMAP ready (by 14 Technologies)`);

		function capabilities() {
			const caps = ["IMAP4rev1", "LITERAL+", "SASL-IR", "ID", "ENABLE", "IDLE", "NAMESPACE", "UIDPLUS", "MOVE", "SPECIAL-USE", "UNSELECT", "CHILDREN"];
			if (state === "notauth") {
				if (tlsOptions && !secure) caps.push("STARTTLS", "LOGINDISABLED");
				else caps.push("AUTH=PLAIN");
			}
			return caps;
		}

		async function run(line) {
			if (state === "logout") return;
			if (idle) return endIdle(line);
			if (pendingAuth) {
				const tag = pendingAuth;
				pendingAuth = null;
				if (line.trim() === "*") return write(`${tag} BAD Authentication cancelled\r\n`);
				return plainLogin(tag, line.trim());
			}
			const m = /^([^\s(){%*"\\\]]+) ([A-Za-z]+)(?: ([\s\S]*))?$/.exec(line);
			if (!m) return untagged("BAD Expected a tag and a command");
			const [, tag, rawCommand, rest = ""] = m;
			let command = rawCommand.toUpperCase();
			try {
				let tokens = tokenize(rest);
				let uid = false;
				if (command === "UID") {
					uid = true;
					command = text(tokens.shift() ?? "").toUpperCase();
					if (!["FETCH", "SEARCH", "STORE", "COPY", "MOVE", "EXPUNGE"].includes(command)) throw bad("Unknown UID command");
				}
				const message = await dispatch(tag, command, tokens, uid);
				if (message !== undefined) write(`${tag} ${message}\r\n`);
			} catch (error) {
				if (error instanceof ImapError) return write(`${tag} ${error.status} ${error.message}\r\n`);
				if (error instanceof SyntaxError) return write(`${tag} BAD ${error.message}\r\n`);
				if (error instanceof JmapError && error.type === "auth") {
					untagged("BYE The MailOS app password is no longer valid");
					return close();
				}
				log("imap error", auth?.address, command, error?.message);
				write(`${tag} NO [UNAVAILABLE] MailOS is unreachable, try again\r\n`);
			}
		}

		function need(...states) {
			if (!states.includes(state)) throw bad(state === "notauth" ? "Log in first" : state === "auth" ? "Select a mailbox first" : "Command not valid now");
		}

		async function dispatch(tag, command, tokens, uid) {
			switch (command) {
				case "CAPABILITY":
					untagged(`CAPABILITY ${capabilities().join(" ")}`);
					return "OK CAPABILITY completed";
				case "NOOP":
				case "CHECK":
					if (sel) await refresh(true);
					return `OK ${command} completed`;
				case "LOGOUT":
					untagged("BYE MailOS IMAP signing off");
					write(`${tag} OK LOGOUT completed\r\n`);
					close();
					return undefined;
				case "ID":
					untagged('ID ("name" "MailOS Bridge" "vendor" "14 Technologies" "support-url" "https://github.com/14technologies/mailos")');
					return "OK ID completed";
				case "ENABLE":
					need("auth", "selected");
					untagged("ENABLED");
					return "OK ENABLE completed";
				case "STARTTLS":
					need("notauth");
					if (!tlsOptions || secure) throw bad("TLS is not available here");
					write(`${tag} OK Begin TLS negotiation now\r\n`);
					startTls();
					return undefined;
				case "LOGIN": {
					need("notauth");
					if (tlsOptions && !secure) throw no("[PRIVACYREQUIRED] Use STARTTLS or port 993 first");
					if (tokens.length < 2) throw bad("LOGIN needs a username and a password");
					return login(tag, fromUtf8(text(tokens[0])), fromUtf8(text(tokens[1])));
				}
				case "AUTHENTICATE": {
					need("notauth");
					if (tlsOptions && !secure) throw no("[PRIVACYREQUIRED] Use STARTTLS or port 993 first");
					if (text(tokens[0] ?? "").toUpperCase() !== "PLAIN") throw no("[CANNOT] Only AUTHENTICATE PLAIN is supported");
					if (tokens[1] !== undefined) return plainLogin(tag, text(tokens[1]) === "=" ? "" : text(tokens[1]));
					pendingAuth = tag;
					write("+ \r\n");
					return undefined;
				}
				case "NAMESPACE":
					need("auth", "selected");
					untagged('NAMESPACE (("" "/")) NIL NIL');
					return "OK NAMESPACE completed";
				case "LIST":
				case "LSUB":
				case "XLIST":
					need("auth", "selected");
					return list(command, tokens);
				case "STATUS":
					need("auth", "selected");
					return status(tokens);
				case "SELECT":
				case "EXAMINE":
					need("auth", "selected");
					return select(tokens, command === "EXAMINE");
				case "CREATE":
				case "DELETE":
				case "RENAME":
				case "SUBSCRIBE":
				case "UNSUBSCRIBE":
					need("auth", "selected");
					return manageFolder(command, tokens);
				case "APPEND":
					need("auth", "selected");
					return append(tokens);
				case "IDLE":
					need("auth", "selected");
					startIdle(tag);
					return undefined;
				case "CLOSE":
				case "UNSELECT":
					need("selected");
					if (command === "CLOSE" && !sel.readOnly) await expunge(null, { silent: true });
					sel = null;
					state = "auth";
					return `OK ${command} completed`;
				case "EXPUNGE":
					need("selected");
					if (uid && !tokens.length) throw bad("UID EXPUNGE needs a UID set");
					return expunge(uid ? text(tokens[0]) : null, { silent: false });
				case "FETCH":
					need("selected");
					return fetch(tokens, uid);
				case "STORE":
					need("selected");
					return storeFlags(tokens, uid);
				case "SEARCH":
					need("selected");
					return search(tokens, uid);
				case "COPY":
				case "MOVE":
					need("selected");
					return copyOrMove(tokens, uid, command === "MOVE");
				default:
					throw bad(`Unknown command ${command}`);
			}
		}

		// --- TLS and login ---------------------------------------------------------

		function startTls() {
			rawSocket.removeListener("data", onData);
			const secured = new tls.TLSSocket(rawSocket, { isServer: true, ...tlsOptions });
			secured.on("data", onData);
			secured.on("error", () => secured.destroy());
			socket = secured;
			secure = true;
		}

		async function login(tag, username, password) {
			const result = await authenticate(username, password);
			if (!result.ok) {
				authFailures += 1;
				const code = result.temporary ? "UNAVAILABLE" : "AUTHENTICATIONFAILED";
				write(`${tag} NO [${code}] ${result.reason}\r\n`);
				if (authFailures >= 3) {
					untagged("BYE Too many failed logins");
					close();
				}
				return undefined;
			}
			auth = result;
			state = "auth";
			log("imap login", result.address);
			return `OK [CAPABILITY ${capabilities().join(" ")}] Logged in`;
		}

		async function plainLogin(tag, b64) {
			const parts = Buffer.from(b64, "base64").toString("utf8").split("\0");
			const message = await login(tag, parts[1] ?? "", parts[2] ?? "");
			if (message) write(`${tag} ${message}\r\n`);
			return undefined;
		}

		// --- folders ---------------------------------------------------------------

		async function folders(force = false) {
			if (!force && folderCache && Date.now() - folderCache.at < 5_000) return folderCache.list;
			const { list } = await auth.client.listFolders(auth.mailbox.id);
			const mapped = list.map((box) => ({
				id: box.id,
				role: box.role ?? null,
				name: box.role === "inbox" ? "INBOX" : String(box.name),
				imapName: box.role === "inbox" ? "INBOX" : encodeMailboxName(String(box.name)),
				total: box.totalEmails ?? 0,
				readOnly: box.myRights ? !box.myRights.maySetSeen : false,
			}));
			mapped.sort((a, b) => {
				const ra = a.role ? ROLE_ORDER.indexOf(a.role) : 99;
				const rb = b.role ? ROLE_ORDER.indexOf(b.role) : 99;
				return ra - rb || a.name.localeCompare(b.name);
			});
			folderCache = { at: Date.now(), list: mapped };
			return mapped;
		}

		async function findFolder(token, { force = false } = {}) {
			const raw = text(token).replace(/\/+$/, "");
			const all = await folders(force);
			if (raw.toUpperCase() === "INBOX") return all.find((f) => f.role === "inbox") ?? null;
			const name = decodeMailboxName(fromUtf8(raw));
			return all.find((f) => f.name === name) ?? all.find((f) => f.name.toLowerCase() === name.toLowerCase() && f.role !== "inbox") ?? null;
		}

		async function list(command, tokens) {
			const selection = Array.isArray(tokens[0]) ? tokens.shift().map((t) => text(t).toUpperCase()) : [];
			if (tokens.length < 2) throw bad(`${command} needs a reference and a mailbox pattern`);
			const reference = text(tokens[0]) ?? "";
			const patterns = (Array.isArray(tokens[1]) ? tokens[1] : [tokens[1]]).map((t) => text(t) ?? "");
			const kind = command === "LSUB" ? "LSUB" : command;
			if (patterns.length === 1 && patterns[0] === "") {
				untagged(`${kind} (\\Noselect) "/" ""`);
				return `OK ${command} completed`;
			}
			const regexes = patterns.map((pattern) => {
				const full = reference + pattern;
				const source = full.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/%/g, "[^/]*");
				return new RegExp(`^${source}$`);
			});
			for (const folder of await folders()) {
				const matches = regexes.some((re) => re.test(folder.imapName) || (folder.role === "inbox" && re.test("INBOX")) || (folder.role === "inbox" && new RegExp(re.source, "i").test("INBOX")));
				if (!matches) continue;
				if (selection.includes("SPECIAL-USE") && !SPECIAL_USE[folder.role]) continue;
				const attrs = ["\\HasNoChildren"];
				if (SPECIAL_USE[folder.role] && kind !== "LSUB") attrs.push(SPECIAL_USE[folder.role]);
				if (kind === "XLIST" && folder.role === "inbox") attrs.push("\\Inbox");
				untagged(`${kind} (${attrs.join(" ")}) "/" ${istr(folder.imapName)}`);
			}
			return `OK ${command} completed`;
		}

		async function status(tokens) {
			const folder = await findFolder(tokens[0] ?? "", { force: true });
			if (!folder) throw no("[NONEXISTENT] No such mailbox");
			const items = (Array.isArray(tokens[1]) ? tokens[1] : []).map((t) => text(t).toUpperCase());
			const out = [];
			let uidnext = null;
			if (items.includes("UIDNEXT") || items.includes("MESSAGES")) {
				// Give every message a UID now, so UIDNEXT is right for clients that poll with STATUS.
				const { ids } = await auth.client.queryIds({ inMailbox: folder.id }, maxMessages);
				store.reconcile(folder.id, ids);
				if (sel?.folder.id === folder.id) await refresh(false);
				uidnext = store.mailbox(folder.id).uidnext;
				folder.total = ids.length;
			}
			for (const item of items) {
				if (item === "MESSAGES") out.push(`MESSAGES ${sel?.folder.id === folder.id ? sel.view.length : folder.total}`);
				else if (item === "RECENT") out.push("RECENT 0");
				else if (item === "UIDNEXT") out.push(`UIDNEXT ${uidnext}`);
				else if (item === "UIDVALIDITY") out.push(`UIDVALIDITY ${store.mailbox(folder.id).uidvalidity}`);
				else if (item === "UNSEEN") out.push(`UNSEEN ${await auth.client.count({ inMailbox: folder.id, notKeyword: "$seen" })}`);
				else throw bad(`Unknown STATUS item ${item}`);
			}
			untagged(`STATUS ${istr(folder.imapName)} (${out.join(" ")})`);
			return "OK STATUS completed";
		}

		async function manageFolder(command, tokens) {
			if (command === "SUBSCRIBE" || command === "UNSUBSCRIBE") return `OK ${command} completed`;
			const name = decodeMailboxName(fromUtf8(text(tokens[0] ?? ""))).replace(/\/+$/, "").trim();
			if (!name) throw bad("Mailbox name required");
			if (command === "CREATE") {
				if (await findFolder(tokens[0], { force: true })) throw no("[ALREADYEXISTS] That mailbox already exists");
				await folderChange({ create: { c: { parentId: auth.mailbox.id, name } } });
			} else {
				const folder = await findFolder(tokens[0], { force: true });
				if (!folder) throw no("[NONEXISTENT] No such mailbox");
				if (folder.role) throw no("[CANNOT] System mailboxes cannot be changed");
				if (command === "DELETE") {
					await folderChange({ destroy: [folder.id] });
					store.dropMailbox(folder.id);
					if (sel?.folder.id === folder.id) {
						sel = null;
						state = "auth";
					}
				} else {
					const to = decodeMailboxName(fromUtf8(text(tokens[1] ?? ""))).replace(/\/+$/, "").trim();
					if (!to) throw bad("New mailbox name required");
					if (await findFolder(tokens[1])) throw no("[ALREADYEXISTS] That mailbox already exists");
					await folderChange({ update: { [folder.id]: { name: to } } });
				}
			}
			folderCache = null;
			return `OK ${command} completed`;
		}

		async function folderChange(change) {
			try {
				await auth.client.setFolder(change);
			} catch (error) {
				if (error instanceof JmapError && error.type && error.type !== "auth") {
					const reason = error.type === "mailboxHasEmail" ? "[INUSE] Move the messages out of this folder first" : `[CANNOT] ${error.message}`;
					throw no(reason);
				}
				throw error;
			}
		}

		// --- selected mailbox state --------------------------------------------------

		const flagsOf = (entry) => {
			const flags = [...entry.kw].map((k) => KEYWORD_FLAG[k] ?? k);
			for (const flag of store.localFlags(sel.folder.id, entry.id)) if (!flags.includes(flag)) flags.push(flag);
			return flags;
		};
		const entryFrom = (email, uid) => ({
			uid,
			id: email.id,
			blobId: email.blobId ?? `msg~${email.id}`,
			kw: new Set(Object.keys(email.keywords ?? {}).filter((k) => email.keywords[k])),
			date: Date.parse(email.receivedAt) || Date.now(),
			size: email.size ?? 0,
			gone: false,
		});
		const sameKeywords = (entry, email) => {
			const next = Object.keys(email.keywords ?? {}).filter((k) => email.keywords[k]);
			return next.length === entry.kw.size && next.every((k) => entry.kw.has(k));
		};

		async function select(tokens, readOnly) {
			sel = null;
			state = "auth";
			const folder = await findFolder(tokens[0] ?? "", { force: true });
			if (!folder) throw no("[NONEXISTENT] No such mailbox");
			sel = { folder, readOnly: readOnly || folder.readOnly, view: [], state: null, highestUid: 0, checked: 0 };
			state = "selected";
			await fullSync(true, { quiet: true });
			const box = store.mailbox(folder.id);
			untagged("FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)");
			untagged(`OK [PERMANENTFLAGS (${sel.readOnly ? "" : "\\Answered \\Flagged \\Deleted \\Seen \\*"})] Flags you can change`);
			untagged(`${sel.view.length} EXISTS`);
			untagged("0 RECENT");
			const firstUnseen = sel.view.findIndex((entry) => !entry.kw.has("$seen"));
			if (firstUnseen >= 0) untagged(`OK [UNSEEN ${firstUnseen + 1}] First unseen message`);
			untagged(`OK [UIDVALIDITY ${box.uidvalidity}] UIDs valid`);
			untagged(`OK [UIDNEXT ${box.uidnext}] Predicted next UID`);
			return `OK [${sel.readOnly ? "READ-ONLY" : "READ-WRITE"}] ${readOnly ? "EXAMINE" : "SELECT"} completed`;
		}

		/** Rebuilds the view from a full listing and reports the differences. */
		async function fullSync(allowExpunge, { quiet = false } = {}) {
			const { ids, state: emailState } = await auth.client.queryIds({ inMailbox: sel.folder.id }, maxMessages);
			const listed = store.reconcile(sel.folder.id, ids);
			const { list } = await auth.client.getEmails(ids, EMAIL_PROPS);
			const byId = new Map(list.map((email) => [email.id, email]));
			const current = new Map(sel.view.filter((e) => !e.gone).map((e) => [e.id, e]));
			const removed = new Set();
			const added = [];
			const changed = [];
			const keep = new Set();
			for (const { id, uid } of listed) {
				const email = byId.get(id);
				if (!email) continue;
				const entry = current.get(id);
				if (entry && entry.uid === uid) {
					keep.add(id);
					if (!sameKeywords(entry, email)) {
						entry.kw = entryFrom(email, uid).kw;
						changed.push(entry);
					}
				} else added.push(email);
			}
			for (const entry of current.values()) if (!keep.has(entry.id)) removed.add(entry.id);
			apply({ removed, added, changed, allowExpunge, quiet, released: true });
			sel.state = emailState;
			sel.checked = Date.now();
		}

		/** Catches up with JMAP changes since the last sync. */
		async function refresh(allowExpunge) {
			if (!sel) return;
			const changes = sel.state ? await auth.client.emailChanges(sel.state) : null;
			if (!changes) return fullSync(allowExpunge);
			const removed = new Set();
			const added = [];
			const changed = [];
			if (changes.changed.length || changes.destroyed.length) {
				const live = new Map(sel.view.filter((e) => !e.gone).map((e) => [e.id, e]));
				for (const id of changes.destroyed) if (live.has(id)) removed.add(id);
				const ids = changes.changed.filter((id) => !changes.destroyed.includes(id));
				const { list, notFound } = ids.length ? await auth.client.getEmails(ids, EMAIL_PROPS) : { list: [], notFound: [] };
				for (const id of notFound) if (live.has(id)) removed.add(id);
				for (const email of list) {
					const here = !!email.mailboxIds?.[sel.folder.id];
					const entry = live.get(email.id);
					if (entry && !here) removed.add(email.id);
					else if (entry && !sameKeywords(entry, email)) {
						entry.kw = entryFrom(email, entry.uid).kw;
						changed.push(entry);
					} else if (!entry && here) added.push(email);
				}
			}
			apply({ removed, added, changed, allowExpunge });
			sel.state = changes.state;
			sel.checked = Date.now();
		}

		function apply({ removed, added, changed, allowExpunge, quiet = false, released = false }) {
			for (const entry of sel.view) {
				if (!entry.gone && removed.has(entry.id)) {
					entry.gone = true;
					if (!released) store.release(sel.folder.id, entry.id);
				}
			}
			added.sort((a, b) => (Date.parse(a.receivedAt) || 0) - (Date.parse(b.receivedAt) || 0));
			const fresh = [];
			for (const email of added) {
				let uid = store.assign(sel.folder.id, email.id);
				if (uid <= sel.highestUid) {
					// Another connection gave it a UID this client may already have passed.
					store.release(sel.folder.id, email.id);
					uid = store.assign(sel.folder.id, email.id);
				}
				fresh.push(entryFrom(email, uid));
			}
			fresh.sort((a, b) => a.uid - b.uid);
			for (const entry of fresh) {
				sel.view.push(entry);
				sel.highestUid = Math.max(sel.highestUid, entry.uid);
			}
			if (quiet) {
				sel.view = sel.view.filter((e) => !e.gone);
				return;
			}
			if (allowExpunge) expungeGone();
			if (fresh.length) untagged(`${sel.view.length} EXISTS`);
			for (const entry of changed) {
				const seq = sel.view.indexOf(entry) + 1;
				if (seq > 0) untagged(`${seq} FETCH (UID ${entry.uid} FLAGS (${flagsOf(entry).join(" ")}))`);
			}
		}

		function expungeGone({ silent = false } = {}) {
			for (let i = sel.view.length - 1; i >= 0; i--) {
				if (!sel.view[i].gone) continue;
				if (!silent) untagged(`${i + 1} EXPUNGE`);
				sel.view.splice(i, 1);
			}
		}

		async function refreshIfStale(allowExpunge) {
			if (Date.now() - sel.checked > STALE_MS) await refresh(allowExpunge);
		}

		/** Entries a sequence set (or UID set) names, oldest first. */
		function targets(setToken, uid) {
			const value = text(setToken);
			if (!isSequenceSet(value)) throw bad("Bad sequence set");
			if (!sel.view.length) {
				if (uid) return [];
				throw bad("The mailbox is empty");
			}
			if (uid) {
				const test = parseSequenceSet(value, sel.view.at(-1).uid);
				return sel.view.filter((entry) => test(entry.uid));
			}
			const test = parseSequenceSet(value, sel.view.length);
			if (value.split(/[,:]/).some((n) => n !== "*" && Number(n) > sel.view.length)) throw bad("No such message");
			return sel.view.filter((_, i) => test(i + 1));
		}

		// --- message content -----------------------------------------------------------

		async function rawOf(entry) {
			let raw = raws.get(entry.id);
			if (raw === undefined) {
				raw = toCrlf(await auth.client.downloadBlob(entry.blobId));
				raws.set(entry.id, raw);
			}
			if (!store.getMeta(entry.id)) store.putMeta(entry.id, describe(raw));
			return raw;
		}

		async function metaOf(entry) {
			const cached = store.getMeta(entry.id);
			if (cached) return cached;
			await rawOf(entry);
			return store.getMeta(entry.id);
		}

		async function fetch(tokens, uid) {
			if (tokens.length < 2) throw bad("FETCH needs a sequence set and items");
			uid ? await refreshIfStale(true) : await refreshIfStale(false);
			const list = targets(tokens[0], uid);
			const items = parseFetchItems(tokens[1]);
			if (uid && !items.some((item) => item.name === "UID")) items.unshift({ name: "UID" });
			const setsSeen = items.some((item) => (item.name === "BODY" && item.section && !item.peek) || item.name === "RFC822" || item.name === "RFC822.TEXT");
			const needsRaw = items.some((item) => item.name === "RFC822" || item.name === "RFC822.TEXT" || (item.name === "BODY" && item.section && (item.section.path.length || !item.section.text.startsWith("HEADER"))));
			const needsMeta = items.some((item) => ["ENVELOPE", "BODYSTRUCTURE", "RFC822.SIZE", "RFC822.HEADER", "BODY"].includes(item.name));
			const live = list.filter((entry) => !entry.gone);

			const nowSeen = new Set();
			if (setsSeen && !sel.readOnly) {
				const unseen = live.filter((entry) => !entry.kw.has("$seen"));
				if (unseen.length) {
					const failed = await auth.client.setEmails({ update: Object.fromEntries(unseen.map((entry) => [entry.id, { "keywords/$seen": true }])) });
					for (const entry of unseen) {
						if (failed[entry.id]) continue;
						entry.kw.add("$seen");
						nowSeen.add(entry);
					}
				}
			}

			// Download a few messages ahead while earlier responses are written.
			const loads = new Map();
			const load = (entry) => {
				if (!loads.has(entry)) loads.set(entry, (async () => ({ raw: needsRaw ? await rawOf(entry) : null, meta: needsMeta || needsRaw ? await metaOf(entry) : null }))());
				return loads.get(entry);
			};
			for (let i = 0; i < live.length; i++) {
				const entry = live[i];
				for (let k = i; k < Math.min(live.length, i + 4); k++) if (needsRaw || needsMeta) load(live[k]).catch(() => {});
				const { raw, meta } = needsRaw || needsMeta ? await load(entry) : {};
				loads.delete(entry);
				const parts = [];
				let tree = null;
				const withFlags = nowSeen.has(entry) && !items.some((item) => item.name === "FLAGS");
				for (const item of items) {
					switch (item.name) {
						case "UID":
							parts.push(`UID ${entry.uid}`);
							break;
						case "FLAGS":
							parts.push(`FLAGS (${flagsOf(entry).join(" ")})`);
							break;
						case "INTERNALDATE":
							parts.push(`INTERNALDATE "${formatDateTime(entry.date)}"`);
							break;
						case "RFC822.SIZE":
							parts.push(`RFC822.SIZE ${meta.size}`);
							break;
						case "ENVELOPE":
							parts.push(`ENVELOPE ${meta.envelope}`);
							break;
						case "BODYSTRUCTURE":
							parts.push(`BODYSTRUCTURE ${meta.bodystructure}`);
							break;
						case "RFC822":
							parts.push(`RFC822 {${raw.length}}\r\n${raw}`);
							break;
						case "RFC822.HEADER":
							parts.push(`RFC822.HEADER {${meta.header.length}}\r\n${meta.header}`);
							break;
						case "RFC822.TEXT": {
							const body = raw.slice(meta.header.length);
							parts.push(`RFC822.TEXT {${body.length}}\r\n${body}`);
							break;
						}
						case "BODY": {
							if (!item.section) {
								parts.push(`BODY ${meta.body}`);
								break;
							}
							const { section } = item;
							let data;
							if (!section.path.length && section.text === "HEADER") data = meta.header;
							else if (!section.path.length && section.text.startsWith("HEADER.FIELDS")) data = headerFields(meta.header, section.fields, section.text === "HEADER.FIELDS.NOT");
							else {
								tree ??= parsePart(raw);
								data = sectionBytes(raw, tree, section) ?? "";
							}
							let label = item.label;
							if (item.partial) {
								data = data.slice(item.partial.start, item.partial.length === null ? undefined : item.partial.start + item.partial.length);
								label += `<${item.partial.start}>`;
							}
							parts.push(`${label} {${data.length}}\r\n${data}`);
							break;
						}
					}
				}
				if (withFlags) parts.push(`FLAGS (${flagsOf(entry).join(" ")})`);
				await send(`* ${sel.view.indexOf(entry) + 1} FETCH (${parts.join(" ")})\r\n`);
			}
			return `OK ${uid ? "UID " : ""}FETCH completed`;
		}

		// --- flags ---------------------------------------------------------------------

		async function storeFlags(tokens, uid) {
			if (tokens.length < 3) throw bad("STORE needs a set, an item and flags");
			if (sel.readOnly) throw no("[READ-ONLY] The mailbox is read-only");
			uid ? await refreshIfStale(true) : await refreshIfStale(false);
			const list = targets(tokens[0], uid).filter((entry) => !entry.gone);
			const m = /^([+-]?)FLAGS(\.SILENT)?$/i.exec(text(tokens[1]));
			if (!m) throw bad("STORE item must be FLAGS, +FLAGS or -FLAGS");
			const flags = (Array.isArray(tokens[2]) ? tokens[2] : tokens.slice(2)).map((t) => normalizeFlag(text(t))).filter((f) => f !== "\\Recent" && f !== "\\Draft");
			const update = {};
			const local = [];
			for (const entry of list) {
				const current = new Set(flagsOf(entry));
				const next = new Set(m[1] === "+" ? [...current, ...flags] : m[1] === "-" ? [...current].filter((f) => !flags.includes(f)) : [...flags, ...(current.has("\\Draft") ? ["\\Draft"] : [])]);
				const patch = {};
				for (const [flag, keyword] of Object.entries(SERVER_FLAGS)) {
					if (current.has(flag) !== next.has(flag)) patch[`keywords/${keyword}`] = next.has(flag) ? true : null;
				}
				if (Object.keys(patch).length) update[entry.id] = patch;
				for (const flag of new Set([...current, ...next])) {
					if (SERVER_FLAGS[flag] || flag === "\\Draft" || current.has(flag) === next.has(flag)) continue;
					local.push([entry, flag, next.has(flag)]);
				}
			}
			const failed = Object.keys(update).length ? await auth.client.setEmails({ update }) : {};
			for (const [id, patch] of Object.entries(update)) {
				if (failed[id]) continue;
				const entry = list.find((e) => e.id === id);
				for (const [key, value] of Object.entries(patch)) {
					const keyword = key.slice("keywords/".length);
					if (value) entry.kw.add(keyword);
					else entry.kw.delete(keyword);
				}
			}
			for (const [entry, flag, on] of local) if (!failed[entry.id]) store.setLocalFlag(sel.folder.id, entry.id, flag, on);
			if (!m[2]) {
				for (const entry of list) untagged(`${sel.view.indexOf(entry) + 1} FETCH (${uid ? `UID ${entry.uid} ` : ""}FLAGS (${flagsOf(entry).join(" ")}))`);
			}
			if (Object.keys(failed).length) throw no(`[CANNOT] ${Object.keys(failed).length} message(s) could not be changed`);
			return `OK ${uid ? "UID " : ""}STORE completed`;
		}

		// --- search --------------------------------------------------------------------

		async function search(tokens, uid) {
			uid ? await refreshIfStale(true) : await refreshIfStale(false);
			if (text(tokens[0] ?? "").toUpperCase() === "CHARSET") {
				const charset = text(tokens[1] ?? "").toUpperCase();
				if (!["UTF-8", "US-ASCII"].includes(charset)) throw no("[BADCHARSET (UTF-8 US-ASCII)] Unsupported charset");
				tokens = tokens.slice(2);
			}
			const tree = parseSearch([...tokens]);
			await resolveTextKeys(tree);
			const maxUid = sel.view.at(-1)?.uid ?? 0;
			const hits = [];
			sel.view.forEach((entry, i) => {
				if (!entry.gone && matches(tree, entry, i + 1, maxUid)) hits.push(uid ? entry.uid : i + 1);
			});
			untagged(`SEARCH${hits.length ? ` ${hits.join(" ")}` : ""}`);
			return `OK ${uid ? "UID " : ""}SEARCH completed`;
		}

		async function resolveTextKeys(node) {
			if (node.items) {
				for (const child of node.items) await resolveTextKeys(child);
				return;
			}
			let filter = null;
			const value = fromUtf8(node.value);
			if (TEXT_KEYS[node.key]) filter = { [TEXT_KEYS[node.key]]: value };
			else if (node.key === "HEADER") {
				const field = node.field.toLowerCase();
				if (TEXT_KEYS[field.toUpperCase()] && field !== "body" && field !== "text") filter = { [field]: value };
				else if (["message-id", "in-reply-to", "references"].includes(field)) filter = { header: value ? [node.field, value] : [node.field] };
				else if (!value) node.all = true;
				else filter = { text: value };
			}
			if (filter) {
				const { ids } = await auth.client.queryIds({ inMailbox: sel.folder.id, ...filter }, maxMessages);
				node.ids = new Set(ids);
			}
		}

		function matches(node, entry, seq, maxUid) {
			if (node.op === "and") return node.items.every((child) => matches(child, entry, seq, maxUid));
			if (node.op === "or") return node.items.some((child) => matches(child, entry, seq, maxUid));
			if (node.op === "not") return !matches(node.items[0], entry, seq, maxUid);
			const flags = () => flagsOf(entry);
			const day = () => {
				const d = new Date(entry.date);
				return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
			};
			const size = () => store.getMeta(entry.id)?.size ?? entry.size;
			switch (node.key) {
				case "ALL":
				case "OLD":
					return true;
				case "NEW":
				case "RECENT":
					return false;
				case "ANSWERED":
				case "DELETED":
				case "DRAFT":
				case "FLAGGED":
				case "SEEN":
					return flags().includes(`\\${node.key[0]}${node.key.slice(1).toLowerCase()}`);
				case "UNANSWERED":
				case "UNDELETED":
				case "UNDRAFT":
				case "UNFLAGGED":
				case "UNSEEN":
					return !flags().includes(`\\${node.key[2]}${node.key.slice(3).toLowerCase()}`);
				case "KEYWORD":
					return flags().some((f) => f.toLowerCase() === node.value.toLowerCase());
				case "UNKEYWORD":
					return !flags().some((f) => f.toLowerCase() === node.value.toLowerCase());
				case "LARGER":
					return size() > Number(node.value);
				case "SMALLER":
					return size() < Number(node.value);
				case "BEFORE":
				case "SENTBEFORE":
					return day() < parseSearchDate(node.value);
				case "ON":
				case "SENTON":
					return day() === parseSearchDate(node.value);
				case "SINCE":
				case "SENTSINCE":
					return day() >= parseSearchDate(node.value);
				case "UID":
					return parseSequenceSet(node.value, maxUid)(entry.uid);
				case "SEQ":
					return parseSequenceSet(node.value, sel.view.length)(seq);
				default:
					return node.all || !!node.ids?.has(entry.id);
			}
		}

		// --- moving, deleting, appending -------------------------------------------------

		async function copyOrMove(tokens, uid, isMove) {
			if (tokens.length < 2) throw bad(`${isMove ? "MOVE" : "COPY"} needs a set and a mailbox`);
			const dest = await findFolder(tokens[1], { force: true });
			if (!dest) throw no("[TRYCREATE] No such mailbox");
			if (isMove && sel.readOnly) throw no("[READ-ONLY] The mailbox is read-only");
			const list = targets(tokens[0], uid).filter((entry) => !entry.gone);
			const name = isMove ? "MOVE" : "COPY";
			if (dest.id === sel.folder.id) {
				if (isMove) throw no("[CANNOT] The message is already in that mailbox");
				return `OK ${name} completed`;
			}
			if (!list.length) return `OK ${name} completed`;
			// MailOS keeps one copy of each message, so a copy is a move: mail apps that
			// "copy, then delete the original" end up with exactly what they asked for.
			const failed = await auth.client.setEmails({ update: Object.fromEntries(list.map((entry) => [entry.id, { mailboxIds: { [dest.id]: true } }])) });
			const moved = list.filter((entry) => !failed[entry.id]);
			const srcUids = [];
			const dstUids = [];
			for (const entry of moved) {
				srcUids.push(entry.uid);
				dstUids.push(store.assign(dest.id, entry.id));
				store.release(sel.folder.id, entry.id);
				entry.gone = true;
			}
			const copyuid = moved.length ? `[COPYUID ${store.mailbox(dest.id).uidvalidity} ${srcUids.join(",")} ${dstUids.join(",")}] ` : "";
			if (isMove) {
				if (copyuid) untagged(`OK ${copyuid}Moved`);
				expungeGone();
			}
			if (moved.length < list.length) {
				const reason = Object.values(failed)[0]?.description ?? "MailOS refused the move";
				throw no(`[CANNOT] ${list.length - moved.length} message(s) not moved: ${reason}`);
			}
			return `OK ${isMove ? "" : copyuid}${name} completed`;
		}

		async function expunge(uidSet, { silent }) {
			if (sel.readOnly) {
				if (silent) return undefined;
				throw no("[READ-ONLY] The mailbox is read-only");
			}
			let candidates = sel.view.filter((entry) => !entry.gone && store.localFlags(sel.folder.id, entry.id).includes("\\Deleted"));
			if (uidSet) {
				if (!isSequenceSet(uidSet)) throw bad("Bad UID set");
				const test = parseSequenceSet(uidSet, sel.view.at(-1)?.uid ?? 0);
				candidates = candidates.filter((entry) => test(entry.uid));
			}
			let failedCount = 0;
			if (candidates.length) {
				// Only delete what is still here: another app may have moved it meanwhile.
				const { list } = await auth.client.getEmails(candidates.map((entry) => entry.id), ["mailboxIds"]);
				const here = new Set(list.filter((email) => email.mailboxIds?.[sel.folder.id]).map((email) => email.id));
				// Email/set destroy moves mail to Trash; in Trash and Drafts it deletes for good.
				const failed = here.size ? await auth.client.setEmails({ destroy: [...here] }) : {};
				for (const entry of candidates) {
					if (failed[entry.id]) {
						failedCount += 1;
						continue;
					}
					entry.gone = true;
					store.release(sel.folder.id, entry.id);
				}
			}
			expungeGone({ silent });
			if (silent) return undefined;
			if (failedCount) throw no(`[CANNOT] ${failedCount} message(s) could not be deleted`);
			return `OK ${uidSet ? "UID " : ""}EXPUNGE completed`;
		}

		async function append(tokens) {
			const folder = await findFolder(tokens[0] ?? "", { force: true });
			const message = tokens.at(-1);
			if (!(message instanceof IString) || tokens.length < 2) throw bad("APPEND needs a mailbox and a message literal");
			const flags = Array.isArray(tokens[1]) ? tokens[1].map((t) => normalizeFlag(text(t))) : [];
			const dateToken = tokens.slice(1, -1).find((t) => t instanceof IString);
			const receivedAt = dateToken ? parseDateTime(dateToken.value).toISOString() : null;
			if (!folder) throw no("[TRYCREATE] No such mailbox");
			const raw = Buffer.from(message.value, "latin1");
			let emailId;
			if (folder.role === "drafts") {
				const keywords = { $seen: true };
				if (flags.includes("\\Flagged")) keywords.$flagged = true;
				try {
					emailId = await auth.client.importDraft({ raw, draftsId: folder.id, keywords, receivedAt });
				} catch (error) {
					if (error instanceof JmapError && error.type && error.type !== "auth") throw no(`[CANNOT] ${error.message}`);
					throw error;
				}
			} else if (folder.role === "sent") {
				// Mail apps save a copy of what they sent; MailOS already filed it in Sent
				// when it went out through the bridge's SMTP server, so point at that one.
				const source = raw.toString("latin1");
				const end = source.search(/\r?\n\r?\n/);
				const messageId = parseHeaderBlock((end < 0 ? source : source.slice(0, end)).replace(/\r?\n/g, "\r\n")).find(([name]) => name === "message-id")?.[1];
				emailId = store.findSent(auth.address, messageId);
				if (!emailId) throw no("[CANNOT] MailOS files sent mail itself. Send through this bridge's SMTP server and the copy appears in Sent.");
			} else {
				throw no("[CANNOT] MailOS only accepts new messages in Drafts");
			}
			const uid = store.assign(folder.id, emailId);
			for (const flag of flags) if (!SERVER_FLAGS[flag] && flag !== "\\Draft" && flag !== "\\Recent") store.setLocalFlag(folder.id, emailId, flag, true);
			if (sel?.folder.id === folder.id) await refresh(false);
			return `OK [APPENDUID ${store.mailbox(folder.id).uidvalidity} ${uid}] APPEND completed`;
		}

		// --- IDLE ----------------------------------------------------------------------

		function startIdle(tag) {
			write("+ idling\r\n");
			idle = { tag, running: Promise.resolve(), polls: 0 };
			const current = idle;
			current.timer = setInterval(() => {
				current.running = current.running
					.then(async () => {
						if (idle !== current) return;
						current.polls += 1;
						if (sel) await refresh(true);
						if (current.polls % Math.max(1, Math.round(240_000 / idlePollMs)) === 0) untagged("OK Still here");
					})
					.catch((error) => {
						log("imap idle", auth?.address, error?.message);
						if (error instanceof JmapError && error.type === "auth") {
							untagged("BYE The MailOS app password is no longer valid");
							close();
						}
					});
			}, idlePollMs);
		}

		function stopIdle() {
			if (idle) clearInterval(idle.timer);
		}

		async function endIdle(line) {
			const current = idle;
			stopIdle();
			await current.running;
			idle = null;
			if (line.trim().toUpperCase() === "DONE") write(`${current.tag} OK IDLE terminated\r\n`);
			else write(`${current.tag} BAD Expected DONE\r\n`);
		}
	};
}

export function startImap({ port, host = "0.0.0.0", tlsOptions, implicitTls, ...options }) {
	const handler = createImapHandler({ ...options, tlsOptions, implicitTls });
	const server = implicitTls ? tls.createServer(tlsOptions, handler) : net.createServer(handler);
	return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}
