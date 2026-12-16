"use client";

import { getClientSessionToken } from "@/lib/auth/client";

/*
 * A small copy of what the inbox needs to paint (the mailbox list and the first page of a folder),
 * kept on this device so MailOS shows mail the moment it opens instead of after several server
 * round trips. It is always refreshed from the server straight away, belongs to one signed-in
 * session, and is wiped when the account changes or signs out.
 */
const PREFIX = "mailos:boot:";
const MAX_LISTS = 6;
const MAX_BYTES = 400_000;

function sessionKey(): string {
	const token = getClientSessionToken() ?? "cookie";
	let hash = 5381;
	for (let index = 0; index < token.length; index++) hash = ((hash << 5) + hash + token.charCodeAt(index)) | 0;
	return (hash >>> 0).toString(36);
}

type Entry<T> = { s: string; t: number; v: T };

export function readBootCache<T>(name: string): T | undefined {
	if (typeof window === "undefined") return undefined;
	try {
		const raw = localStorage.getItem(PREFIX + name);
		if (!raw) return undefined;
		const entry = JSON.parse(raw) as Entry<T>;
		return entry.s === sessionKey() ? entry.v : undefined;
	} catch {
		return undefined;
	}
}

export function writeBootCache<T>(name: string, value: T) {
	if (typeof window === "undefined") return;
	try {
		const raw = JSON.stringify({ s: sessionKey(), t: Date.now(), v: value } satisfies Entry<T>);
		if (raw.length > MAX_BYTES) return;
		localStorage.setItem(PREFIX + name, raw);
		if (name.startsWith("list:")) trimLists();
	} catch {
		// Storage full or blocked: MailOS simply loads from the server as before.
	}
}

function trimLists() {
	const lists: { key: string; time: number }[] = [];
	for (let index = 0; index < localStorage.length; index++) {
		const key = localStorage.key(index);
		if (!key?.startsWith(PREFIX + "list:")) continue;
		try {
			lists.push({ key, time: (JSON.parse(localStorage.getItem(key) ?? "{}") as Entry<unknown>).t ?? 0 });
		} catch {
			lists.push({ key, time: 0 });
		}
	}
	lists.sort((a, b) => b.time - a.time).slice(MAX_LISTS).forEach(({ key }) => localStorage.removeItem(key));
}

export function clearBootCache() {
	if (typeof window === "undefined") return;
	try {
		const keys: string[] = [];
		for (let index = 0; index < localStorage.length; index++) {
			const key = localStorage.key(index);
			if (key?.startsWith(PREFIX)) keys.push(key);
		}
		keys.forEach((key) => localStorage.removeItem(key));
	} catch {
		// Nothing stored.
	}
}
