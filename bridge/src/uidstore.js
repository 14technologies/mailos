// Small local SQLite store that gives IMAP what JMAP does not have: stable UIDs
// and a UIDVALIDITY per mailbox, IMAP-only flags (\Answered, \Deleted, custom
// keywords), cached message metadata, and the link between a message a mail app
// sent through the bridge's SMTP server and the copy MailOS keeps in Sent.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS mailboxes (
	mailbox TEXT PRIMARY KEY,
	uidvalidity INTEGER NOT NULL,
	uidnext INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS uids (
	mailbox TEXT NOT NULL,
	email TEXT NOT NULL,
	uid INTEGER NOT NULL,
	PRIMARY KEY (mailbox, email)
);
CREATE UNIQUE INDEX IF NOT EXISTS uids_by_uid ON uids (mailbox, uid);
CREATE TABLE IF NOT EXISTS flags (
	scope TEXT NOT NULL,
	email TEXT NOT NULL,
	flag TEXT NOT NULL,
	PRIMARY KEY (scope, email, flag)
);
CREATE TABLE IF NOT EXISTS meta (
	email TEXT PRIMARY KEY,
	data TEXT NOT NULL,
	used INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sent (
	account TEXT NOT NULL,
	message_id TEXT NOT NULL,
	email TEXT NOT NULL,
	created INTEGER NOT NULL,
	PRIMARY KEY (account, message_id)
);
`;

/** Flags kept per mailbox (they describe this copy); the rest follow the message. */
const MAILBOX_SCOPED = new Set(["\\Deleted"]);

export class UidStore {
	/** @param {string} path a file path, or ":memory:" for tests */
	constructor(path = ":memory:", { now = () => Date.now() } = {}) {
		if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
		this.db = new DatabaseSync(path);
		this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
		this.db.exec(SCHEMA);
		this.now = now;
		this.lastValidity = 0;
		const q = (sql) => this.db.prepare(sql);
		this.s = {
			getBox: q("SELECT uidvalidity, uidnext FROM mailboxes WHERE mailbox = ?"),
			addBox: q("INSERT INTO mailboxes (mailbox, uidvalidity, uidnext) VALUES (?, ?, 1)"),
			bumpNext: q("UPDATE mailboxes SET uidnext = ? WHERE mailbox = ?"),
			dropBox: q("DELETE FROM mailboxes WHERE mailbox = ?"),
			dropBoxUids: q("DELETE FROM uids WHERE mailbox = ?"),
			uidsOf: q("SELECT email, uid FROM uids WHERE mailbox = ?"),
			uidOf: q("SELECT uid FROM uids WHERE mailbox = ? AND email = ?"),
			addUid: q("INSERT INTO uids (mailbox, email, uid) VALUES (?, ?, ?)"),
			dropUid: q("DELETE FROM uids WHERE mailbox = ? AND email = ?"),
			flagsOf: q("SELECT scope, flag FROM flags WHERE email = ? AND scope IN ('', ?)"),
			addFlag: q("INSERT OR IGNORE INTO flags (scope, email, flag) VALUES (?, ?, ?)"),
			dropFlag: q("DELETE FROM flags WHERE scope = ? AND email = ? AND flag = ?"),
			dropScoped: q("DELETE FROM flags WHERE scope = ? AND email = ?"),
			getMeta: q("SELECT data FROM meta WHERE email = ?"),
			putMeta: q("INSERT OR REPLACE INTO meta (email, data, used) VALUES (?, ?, ?)"),
			touchMeta: q("UPDATE meta SET used = ? WHERE email = ?"),
			countMeta: q("SELECT count(*) AS n FROM meta"),
			pruneMeta: q("DELETE FROM meta WHERE email IN (SELECT email FROM meta ORDER BY used ASC LIMIT ?)"),
			putSent: q("INSERT OR REPLACE INTO sent (account, message_id, email, created) VALUES (?, ?, ?, ?)"),
			getSent: q("SELECT email FROM sent WHERE account = ? AND message_id = ?"),
			pruneSent: q("DELETE FROM sent WHERE created < ?"),
		};
	}

	close() {
		this.db.close();
	}

	transaction(fn) {
		this.db.exec("BEGIN IMMEDIATE");
		try {
			const result = fn();
			this.db.exec("COMMIT");
			return result;
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
	}

	/** UIDVALIDITY and UIDNEXT for a mailbox, created on first use. */
	mailbox(mailbox) {
		let row = this.s.getBox.get(mailbox);
		if (!row) {
			// Seconds since 2020, always increasing, so a wiped store never reuses a value.
			let validity = Math.max(1, Math.floor((this.now() - Date.UTC(2020, 0, 1)) / 1000)) % 0x7fffffff || 1;
			if (validity <= this.lastValidity) validity = this.lastValidity + 1;
			this.lastValidity = validity;
			this.s.addBox.run(mailbox, validity);
			row = { uidvalidity: validity, uidnext: 1 };
		}
		return { uidvalidity: Number(row.uidvalidity), uidnext: Number(row.uidnext) };
	}

	/** Forget a mailbox (it was deleted or renamed); its UIDs are never reused. */
	dropMailbox(mailbox) {
		this.transaction(() => {
			this.s.dropBox.run(mailbox);
			this.s.dropBoxUids.run(mailbox);
		});
	}

	/**
	 * Makes the stored UIDs match the messages now in the mailbox. `emailIds` is
	 * oldest first; messages without a UID get the next ones in that order, and
	 * messages that left lose theirs (they get a new UID if they come back).
	 * Returns [{ uid, id }] sorted by UID.
	 */
	reconcile(mailbox, emailIds) {
		return this.transaction(() => {
			const box = this.mailbox(mailbox);
			const known = new Map(this.s.uidsOf.all(mailbox).map((row) => [row.email, Number(row.uid)]));
			const want = new Set(emailIds);
			for (const id of known.keys()) {
				if (!want.has(id)) {
					this.s.dropUid.run(mailbox, id);
					this.s.dropScoped.run(mailbox, id);
					known.delete(id);
				}
			}
			let next = box.uidnext;
			for (const id of emailIds) {
				if (known.has(id)) continue;
				this.s.addUid.run(mailbox, id, next);
				known.set(id, next++);
			}
			if (next !== box.uidnext) this.s.bumpNext.run(next, mailbox);
			return [...known].map(([id, uid]) => ({ uid, id })).sort((a, b) => a.uid - b.uid);
		});
	}

	/** The UID of a message in a mailbox, assigning the next one if it has none. */
	assign(mailbox, emailId) {
		return this.transaction(() => {
			const row = this.s.uidOf.get(mailbox, emailId);
			if (row) return Number(row.uid);
			const box = this.mailbox(mailbox);
			this.s.addUid.run(mailbox, emailId, box.uidnext);
			this.s.bumpNext.run(box.uidnext + 1, mailbox);
			return box.uidnext;
		});
	}

	uid(mailbox, emailId) {
		const row = this.s.uidOf.get(mailbox, emailId);
		return row ? Number(row.uid) : null;
	}

	/** A message left the mailbox. */
	release(mailbox, emailId) {
		this.s.dropUid.run(mailbox, emailId);
		this.s.dropScoped.run(mailbox, emailId);
	}

	/** IMAP-only flags of a message as seen from a mailbox. */
	localFlags(mailbox, emailId) {
		return this.s.flagsOf.all(emailId, mailbox).map((row) => row.flag);
	}

	setLocalFlag(mailbox, emailId, flag, on) {
		const scope = MAILBOX_SCOPED.has(flag) ? mailbox : "";
		if (on) this.s.addFlag.run(scope, emailId, flag);
		else this.s.dropFlag.run(scope, emailId, flag);
	}

	/** Cached, immutable facts about a message's MIME (size, headers, structure). */
	getMeta(emailId) {
		const row = this.s.getMeta.get(emailId);
		if (!row) return null;
		this.s.touchMeta.run(this.now(), emailId);
		return JSON.parse(row.data);
	}

	putMeta(emailId, meta, limit = 50_000) {
		this.s.putMeta.run(emailId, JSON.stringify(meta), this.now());
		const { n } = this.s.countMeta.get();
		if (Number(n) > limit * 1.1) this.s.pruneMeta.run(Number(n) - limit);
	}

	/** SMTP side: remember which MailOS message a sent Message-ID became. */
	recordSent(account, messageId, emailId) {
		if (!messageId || !emailId) return;
		this.s.pruneSent.run(this.now() - 7 * 24 * 3600 * 1000);
		this.s.putSent.run(account.toLowerCase(), normalizeMessageId(messageId), emailId, this.now());
	}

	findSent(account, messageId) {
		if (!messageId) return null;
		return this.s.getSent.get(account.toLowerCase(), normalizeMessageId(messageId))?.email ?? null;
	}
}

export function normalizeMessageId(value) {
	return String(value).trim().replace(/^<|>$/g, "").toLowerCase();
}
