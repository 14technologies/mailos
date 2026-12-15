// A small in-memory stand-in for the MailOS JMAP API, close enough to the real
// one (src/lib/jmap in the main app) for IMAP tests: one message lives in one
// mailbox, only $seen and $flagged are stored, Email/import only creates drafts,
// destroy moves to Trash (and deletes from Trash or Drafts), and states are a
// change-log position that Email/changes continues from.
import http from "node:http";

export function createFakeMailos({ token = "app-password-123", mbx = "mbx_1", address = "fariha@example.com" } = {}) {
	const ROLES = ["inbox", "drafts", "sent", "archive", "junk", "trash"];
	const ROLE_NAMES = { inbox: "Inbox", drafts: "Drafts", sent: "Sent", archive: "Archive", junk: "Spam", trash: "Trash" };
	const state = {
		emails: new Map(),
		folders: new Map([[`${mbx}~f~fld1`, "Projects"]]),
		uploads: new Map(),
		seq: 1,
		log: [], // [seq, emailId]
		sent: [],
		requests: 0,
	};
	let nextId = 1;
	let base;

	const touch = (id) => state.log.push([++state.seq, id]);
	const stateString = () => `s${state.seq}`;

	function addEmail({ id = `m${nextId++}`, mailbox = "inbox", raw, receivedAt = new Date().toISOString(), keywords = {}, direction = "inbound" }) {
		const mailboxId = mailbox.includes("~") ? mailbox : `${mbx}~${mailbox}`;
		state.emails.set(id, { id, mailboxId, raw: raw.replace(/\r?\n/g, "\r\n"), receivedAt, keywords: { ...keywords }, direction });
		touch(id);
		return id;
	}

	function mailboxes() {
		const list = [{ id: mbx, name: `Fariha <${address}>`, parentId: null, role: null }];
		for (const role of ROLES) list.push({ id: `${mbx}~${role}`, name: ROLE_NAMES[role], parentId: mbx, role });
		for (const [id, name] of state.folders) list.push({ id, name, parentId: mbx, role: null });
		for (const box of list) {
			const inBox = [...state.emails.values()].filter((e) => e.mailboxId === box.id || (box.parentId === null && e.mailboxId.startsWith(`${mbx}~`)));
			box.totalEmails = inBox.length;
			box.unreadEmails = inBox.filter((e) => !e.keywords.$seen).length;
			box.myRights = { maySetSeen: true, mayAddItems: true, mayRemoveItems: true };
		}
		return list;
	}

	function matches(email, filter) {
		if (!filter) return true;
		if (filter.operator) {
			const results = filter.conditions.map((c) => matches(email, c));
			return filter.operator === "AND" ? results.every(Boolean) : filter.operator === "OR" ? results.some(Boolean) : !results.some(Boolean);
		}
		const lower = email.raw.toLowerCase();
		const headerValue = (name) => (email.raw.match(new RegExp(`^${name}:(.*)$`, "im"))?.[1] ?? "").toLowerCase();
		if (filter.inMailbox && email.mailboxId !== filter.inMailbox) return false;
		if (filter.notKeyword && email.keywords[filter.notKeyword]) return false;
		if (filter.hasKeyword && !email.keywords[filter.hasKeyword]) return false;
		for (const key of ["from", "to", "cc", "bcc", "subject"]) if (filter[key] && !headerValue(key).includes(filter[key].toLowerCase())) return false;
		if (filter.text && !lower.includes(filter.text.toLowerCase())) return false;
		if (filter.body && !lower.split("\r\n\r\n").slice(1).join("\r\n\r\n").includes(filter.body.toLowerCase())) return false;
		if (filter.header) {
			const value = headerValue(filter.header[0]).trim().replace(/^<|>$/g, "");
			if (filter.header.length === 2 ? value !== String(filter.header[1]).toLowerCase().replace(/^<|>$/g, "") : !value) return false;
		}
		return true;
	}

	const emailObject = (email, properties) => {
		const full = {
			id: email.id,
			blobId: `msg~${email.id}`,
			threadId: email.id,
			mailboxIds: { [email.mailboxId]: true },
			keywords: { ...email.keywords, ...(email.direction === "outbound" ? { $seen: true } : {}), ...(email.mailboxId.endsWith("~drafts") ? { $draft: true } : {}) },
			receivedAt: email.receivedAt,
			// Like MailOS, size is the parsed body size, not the raw size.
			size: Math.max(1, email.raw.length - 20),
		};
		if (!properties) return full;
		return Object.fromEntries([["id", email.id], ...properties.filter((p) => p in full).map((p) => [p, full[p]])]);
	};

	function method(name, args, out) {
		const resolve = (value) => {
			if (!value) return value;
			const ref = out.find(([, , id]) => id === value.resultOf);
			return ref?.[1]?.ids;
		};
		switch (name) {
			case "Mailbox/get":
				return { state: stateString(), list: mailboxes(), notFound: [] };
			case "Mailbox/set": {
				const result = { created: {}, updated: {}, destroyed: [], notCreated: {}, notUpdated: {}, notDestroyed: {} };
				for (const [cid, value] of Object.entries(args.create ?? {})) {
					if ([...state.folders.values()].includes(value.name)) result.notCreated[cid] = { type: "invalidProperties", description: "A folder with that name already exists" };
					else {
						const id = `${mbx}~f~fld${state.folders.size + 2}`;
						state.folders.set(id, value.name);
						result.created[cid] = { id };
					}
				}
				for (const [id, patch] of Object.entries(args.update ?? {})) {
					if (!state.folders.has(id)) result.notUpdated[id] = { type: "forbidden" };
					else {
						state.folders.set(id, patch.name);
						result.updated[id] = null;
					}
				}
				for (const id of args.destroy ?? []) {
					if (!state.folders.has(id)) result.notDestroyed[id] = { type: "forbidden" };
					else if ([...state.emails.values()].some((e) => e.mailboxId === id)) result.notDestroyed[id] = { type: "mailboxHasEmail" };
					else {
						state.folders.delete(id);
						result.destroyed.push(id);
					}
				}
				return result;
			}
			case "Identity/get":
				return { list: [{ id: "idn_1", email: address }] };
			case "Email/query": {
				const all = [...state.emails.values()].filter((e) => matches(e, args.filter)).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
				const position = args.position ?? 0;
				const limit = Math.min(args.limit ?? 250, 250);
				return { queryState: stateString(), position, ids: all.slice(position, position + limit).map((e) => e.id), ...(args.calculateTotal ? { total: all.length } : {}) };
			}
			case "Email/get": {
				const ids = args.ids ?? resolve(args["#ids"]) ?? [];
				if (ids.length > 200) return { error: "requestTooLarge" };
				const list = ids.filter((id) => state.emails.has(id)).map((id) => emailObject(state.emails.get(id), args.properties));
				return { state: stateString(), list, notFound: ids.filter((id) => !state.emails.has(id)) };
			}
			case "Email/changes": {
				const since = /^s(\d+)$/.exec(args.sinceState ?? "");
				if (!since || Number(since[1]) > state.seq) return { error: "cannotCalculateChanges" };
				const ids = [...new Set(state.log.filter(([seq]) => seq > Number(since[1])).map(([, id]) => id))];
				return {
					oldState: args.sinceState,
					newState: stateString(),
					hasMoreChanges: false,
					created: [],
					updated: ids.filter((id) => state.emails.has(id)),
					destroyed: ids.filter((id) => !state.emails.has(id)),
				};
			}
			case "Email/set": {
				const result = { oldState: stateString(), updated: {}, destroyed: [], notUpdated: {}, notDestroyed: {} };
				for (const [id, patch] of Object.entries(args.update ?? {})) {
					const email = state.emails.get(id);
					if (!email) {
						result.notUpdated[id] = { type: "notFound" };
						continue;
					}
					if (patch.mailboxIds) {
						const target = Object.keys(patch.mailboxIds).filter((k) => patch.mailboxIds[k]);
						if (target.length !== 1) {
							result.notUpdated[id] = { type: "invalidProperties", description: "A message belongs to exactly one mailbox" };
							continue;
						}
						if (target[0].endsWith("~sent") && email.direction === "inbound") {
							result.notUpdated[id] = { type: "invalidProperties", description: "Received mail cannot be moved to Sent" };
							continue;
						}
						email.mailboxId = target[0];
					}
					for (const [key, value] of Object.entries(patch)) {
						if (!key.startsWith("keywords/")) continue;
						const keyword = key.slice(9);
						if (keyword !== "$seen" && keyword !== "$flagged") continue;
						if (value) email.keywords[keyword] = true;
						else delete email.keywords[keyword];
					}
					touch(id);
					result.updated[id] = null;
				}
				for (const id of args.destroy ?? []) {
					const email = state.emails.get(id);
					if (!email) {
						result.notDestroyed[id] = { type: "notFound" };
						continue;
					}
					if (email.mailboxId.endsWith("~trash") || email.mailboxId.endsWith("~drafts")) state.emails.delete(id);
					else email.mailboxId = `${mbx}~trash`;
					touch(id);
					result.destroyed.push(id);
				}
				result.newState = stateString();
				return result;
			}
			case "Email/import": {
				const created = {};
				const notCreated = {};
				for (const [cid, value] of Object.entries(args.emails)) {
					const target = Object.keys(value.mailboxIds);
					if (target.length !== 1 || !target[0].endsWith("~drafts")) {
						notCreated[cid] = { type: "invalidProperties", description: "New messages can only be created in a Drafts mailbox" };
						continue;
					}
					const raw = state.uploads.get(value.blobId);
					const id = addEmail({ mailbox: "drafts", raw, direction: "outbound", receivedAt: value.receivedAt ?? new Date().toISOString(), keywords: Object.fromEntries(Object.entries(value.keywords ?? {}).filter(([k]) => k === "$seen" || k === "$flagged")) });
					created[cid] = { id, blobId: `msg~${id}` };
				}
				return { created, notCreated };
			}
			case "EmailSubmission/set": {
				const sub = args.create.send;
				const draftId = sub.emailId.startsWith("#") ? out.find(([n]) => n === "Email/import")[1].created.draft.id : sub.emailId;
				const draft = state.emails.get(draftId);
				state.emails.delete(draftId);
				touch(draftId);
				// MailOS sends with its own Message-ID and files the result in Sent.
				const sentId = addEmail({ mailbox: "sent", raw: draft.raw.replace(/^Message-ID:.*$/im, "Message-ID: <provider-123@mailos>"), direction: "outbound" });
				state.sent.push({ identityId: sub.identityId, id: sentId, raw: draft.raw });
				return { created: { send: { id: sentId } } };
			}
			default:
				return { error: "unknownMethod" };
		}
	}

	const server = http.createServer(async (req, res) => {
		state.requests += 1;
		const json = (code, body) => {
			res.writeHead(code, { "Content-Type": "application/json" });
			res.end(JSON.stringify(body));
		};
		if (req.headers.authorization !== `Bearer ${token}`) return json(401, { error: "unauthorized" });
		const chunks = [];
		for await (const c of req) chunks.push(c);
		const body = Buffer.concat(chunks);
		if (req.url === "/jmap/session") {
			return json(200, {
				primaryAccounts: { "urn:ietf:params:jmap:mail": "acc1" },
				apiUrl: `${base}/jmap/api`,
				uploadUrl: `${base}/jmap/upload/{accountId}`,
				downloadUrl: `${base}/jmap/download/{accountId}/{blobId}/{name}?type={type}`,
			});
		}
		if (req.url.startsWith("/jmap/upload/")) {
			const blobId = `up~${state.uploads.size + 1}`;
			state.uploads.set(blobId, body.toString("latin1"));
			return json(201, { blobId });
		}
		if (req.url.startsWith("/jmap/download/")) {
			const blobId = decodeURIComponent(req.url.split("/")[4]);
			const email = state.emails.get(blobId.replace(/^msg~/, ""));
			if (!email) return json(404, {});
			res.writeHead(200, { "Content-Type": "message/rfc822" });
			return res.end(Buffer.from(email.raw, "latin1"));
		}
		if (req.url === "/jmap/api") {
			const { methodCalls } = JSON.parse(body.toString());
			if (methodCalls.length > 32) return json(400, { type: "limit" });
			const out = [];
			for (const [name, args, id] of methodCalls) {
				const result = method(name, args, out);
				out.push(result.error ? ["error", { type: result.error }, id] : [name, result, id]);
			}
			return json(200, { methodResponses: out });
		}
		json(404, {});
	});

	return {
		state,
		addEmail,
		get base() {
			return base;
		},
		async listen() {
			await new Promise((r) => server.listen(0, "127.0.0.1", r));
			base = `http://127.0.0.1:${server.address().port}`;
			return base;
		},
		close: () => server.close(),
		mbx,
		token,
		address,
	};
}
