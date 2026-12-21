import { and, asc, count, desc, eq, inArray, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { getDb } from "@/db";
import { contactListMembers, contactLists, contacts, contactTagLinks, contactTags } from "@/db/schema";
import { escapeLike } from "@/db/sql";
import { newId } from "@/lib/ids";
import { getContactId } from "@/lib/contacts/utils";
import {
	appendNote,
	BUILT_IN_TAGS,
	CONTACT_LIMITS,
	cleanName,
	contactCampaignRow,
	defaultTagStyle,
	nameKey,
	uniqueNames,
	type ContactExportRecord,
	type ContactImportRow,
	type ContactTagStyle,
	type ContactUpsertInput,
} from "@/lib/contacts/book-utils";
import type { ContactBookView, ContactListView, ContactPage, ContactTagView, SavedContactForm } from "@/lib/contacts/book-types";

type Db = ReturnType<typeof getDb>;
type ContactRecord = typeof contacts.$inferSelect;

/** D1 binds at most 100 parameters per statement; keep id lists well under it. */
const ID_CHUNK = 80;

function chunks<T>(items: T[], size = ID_CHUNK): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}

export class ContactBookError extends Error {
	constructor(message: string, readonly status: number) {
		super(message);
	}
}

// ---- Labels and lists by name (created when missing) ----

/** The account's labels with these names, creating the missing ones. Returns them in the order given. */
export async function ensureTags(db: Db, userId: string, names: string[]) {
	const wanted = uniqueNames(names, CONTACT_LIMITS.tag);
	if (!wanted.length) return [];
	const keys = wanted.map(nameKey);
	const find = async () => {
		const found: (typeof contactTags.$inferSelect)[] = [];
		for (const part of chunks(keys)) found.push(...await db.select().from(contactTags).where(and(eq(contactTags.userId, userId), inArray(contactTags.nameKey, part))));
		return found;
	};
	let rows = await find();
	const missing = wanted.filter((name) => !rows.some((row) => row.nameKey === nameKey(name)));
	if (missing.length) {
		const createdAt = new Date();
		// Two requests creating the same label at once: the unique index keeps one, both then read it.
		for (const part of chunks(missing, 15)) {
			await db.insert(contactTags).values(part.map((name) => ({ id: newId("ctag"), userId, name, nameKey: nameKey(name), style: defaultTagStyle(name), createdAt }))).onConflictDoNothing();
		}
		rows = await find();
	}
	return keys.map((key) => rows.find((row) => row.nameKey === key)).filter((row): row is NonNullable<typeof row> => !!row);
}

export async function ensureLists(db: Db, userId: string, names: string[]) {
	const wanted = uniqueNames(names, CONTACT_LIMITS.list);
	if (!wanted.length) return [];
	const keys = wanted.map(nameKey);
	const find = () => db.select().from(contactLists).where(and(eq(contactLists.userId, userId), inArray(contactLists.nameKey, keys)));
	let rows = await find();
	const missing = wanted.filter((name) => !rows.some((row) => row.nameKey === nameKey(name)));
	if (missing.length) {
		const now = new Date();
		for (const name of missing) {
			await db.insert(contactLists).values({ id: newId("clist"), userId, name, nameKey: nameKey(name), createdAt: now, updatedAt: now }).onConflictDoNothing();
		}
		rows = await find();
	}
	return keys.map((key) => rows.find((row) => row.nameKey === key)).filter((row): row is NonNullable<typeof row> => !!row);
}

async function addTagLinks(db: Db, contactIds: string[], tagIds: string[]) {
	const pairs = contactIds.flatMap((contactId) => tagIds.map((tagId) => ({ contactId, tagId, createdAt: new Date() })));
	for (const part of chunks(pairs, 25)) await db.insert(contactTagLinks).values(part).onConflictDoNothing();
}

async function addListMembers(db: Db, contactIds: string[], listIds: string[]) {
	const pairs = contactIds.flatMap((contactId) => listIds.map((listId) => ({ listId, contactId, createdAt: new Date() })));
	for (const part of chunks(pairs, 25)) await db.insert(contactListMembers).values(part).onConflictDoNothing();
	if (listIds.length && contactIds.length) await db.update(contactLists).set({ updatedAt: new Date() }).where(inArray(contactLists.id, listIds));
}

// ---- Upsert (website API and import) ----

async function findContactByEmail(db: Db, userId: string, email: string) {
	const [row] = await db.select().from(contacts).where(and(eq(contacts.userId, userId), eq(contacts.email, email))).limit(1);
	return row ?? null;
}

/** What changes on a stored contact when these fields arrive; fields that were not sent stay. */
function contactPatch(contact: ContactRecord, input: Pick<ContactUpsertInput, "name" | "phone" | "company" | "origin" | "externalId">, notes: string | null) {
	const patch: Partial<ContactRecord> = {};
	if (contact.source !== "manual") patch.source = "manual";
	if (input.name && input.name !== contact.displayName) patch.displayName = input.name;
	if (input.phone && input.phone !== contact.phone) patch.phone = input.phone;
	if (input.company && input.company !== contact.company) patch.company = input.company;
	if (input.externalId && input.externalId !== contact.externalId) patch.externalId = input.externalId;
	// The first source is kept: it says where the person first came from.
	if (input.origin && !contact.origin) patch.origin = input.origin;
	if (notes !== contact.notes) patch.notes = notes;
	return patch;
}

/**
 * Saves a contact by email: creates it, or fills in the fields that were sent without clearing others.
 * Adds the labels and lists given (creating missing ones), then takes off `removeTags` and `removeLists`;
 * a name that is both added and removed ends up removed.
 * Safe to repeat: a retried call changes nothing more (the note is not added twice).
 */
export async function upsertSavedContact(db: Db, userId: string, input: ContactUpsertInput): Promise<{ id: string; created: boolean }> {
	const now = new Date();
	let created = false;
	let contact = await findContactByEmail(db, userId, input.email);
	if (!contact) {
		const id = getContactId(userId, input.email);
		const inserted = await db.insert(contacts).values({
			id,
			userId,
			email: input.email,
			displayName: input.name ?? null,
			source: "manual",
			phone: input.phone ?? null,
			company: input.company ?? null,
			notes: appendNote(null, input.note, now),
			origin: input.origin ?? null,
			externalId: input.externalId ?? null,
			createdAt: now,
			updatedAt: now,
		}).onConflictDoNothing().returning({ id: contacts.id });
		created = inserted.length > 0;
		contact = await findContactByEmail(db, userId, input.email);
		if (!contact) throw new ContactBookError("Contact could not be saved", 500);
	}
	if (!created) {
		const patch = contactPatch(contact, input, appendNote(contact.notes, input.note, now));
		if (Object.keys(patch).length) await db.update(contacts).set({ ...patch, updatedAt: now }).where(eq(contacts.id, contact.id));
	}

	const removeKeys = new Set(input.removeTags.map(nameKey));
	const addTags = await ensureTags(db, userId, input.tags.filter((name) => !removeKeys.has(nameKey(name))));
	if (addTags.length) await addTagLinks(db, [contact.id], addTags.map((tag) => tag.id));
	if (removeKeys.size) {
		const remove = await db.select({ id: contactTags.id }).from(contactTags).where(and(eq(contactTags.userId, userId), inArray(contactTags.nameKey, [...removeKeys])));
		if (remove.length) await db.delete(contactTagLinks).where(and(eq(contactTagLinks.contactId, contact.id), inArray(contactTagLinks.tagId, remove.map((tag) => tag.id))));
	}
	const removeListKeys = new Set(input.removeLists.map(nameKey));
	const lists = await ensureLists(db, userId, input.lists.filter((name) => !removeListKeys.has(nameKey(name))));
	if (lists.length) await addListMembers(db, [contact.id], lists.map((list) => list.id));
	if (removeListKeys.size) {
		const remove = await db.select({ id: contactLists.id }).from(contactLists).where(and(eq(contactLists.userId, userId), inArray(contactLists.nameKey, [...removeListKeys])));
		if (remove.length) await db.delete(contactListMembers).where(and(eq(contactListMembers.contactId, contact.id), inArray(contactListMembers.listId, remove.map((list) => list.id))));
	}
	return { id: contact.id, created };
}

/**
 * Saves spreadsheet rows; every row also gets the chosen labels and lists. Works on all rows at once
 * rather than one by one, to stay within D1's queries per request.
 */
export async function importContacts(db: Db, userId: string, input: ContactImportRow[], options: { labels: string[]; lists: string[] }) {
	const now = new Date();
	// Rows repeating an address become one: later cells win, labels and notes add up.
	const rows = new Map<string, ContactImportRow>();
	for (const row of input.slice(0, CONTACT_LIMITS.importRows)) {
		const earlier = rows.get(row.email);
		rows.set(row.email, earlier ? {
			email: row.email,
			name: row.name ?? earlier.name,
			phone: row.phone ?? earlier.phone,
			company: row.company ?? earlier.company,
			notes: appendNote(earlier.notes, row.notes, now) ?? undefined,
			labels: uniqueNames([...earlier.labels, ...row.labels], CONTACT_LIMITS.tag),
		} : row);
	}
	const emails = [...rows.keys()];
	if (!emails.length) return { created: 0, updated: 0 };

	const existing = await db.select().from(contacts).where(and(eq(contacts.userId, userId), inArray(contacts.email, emails)));
	const known = new Set(existing.map((contact) => contact.email));
	const fresh = emails.filter((email) => !known.has(email)).map((email) => {
		const row = rows.get(email)!;
		return {
			id: getContactId(userId, email),
			userId,
			email,
			displayName: row.name ?? null,
			source: "manual" as const,
			phone: row.phone ?? null,
			company: row.company ?? null,
			notes: row.notes ?? null,
			origin: "import",
			createdAt: now,
			updatedAt: now,
		};
	});
	for (const part of chunks(fresh, 6)) await db.insert(contacts).values(part).onConflictDoNothing();
	for (const contact of existing) {
		const row = rows.get(contact.email)!;
		// Notes of a contact without any are taken as they are, so an exported file imports back unchanged.
		const notes = contact.notes || !row.notes ? appendNote(contact.notes, row.notes, now) : row.notes;
		const patch = contactPatch(contact, { ...row, origin: "import" }, notes);
		if (Object.keys(patch).length) await db.update(contacts).set({ ...patch, updatedAt: now }).where(eq(contacts.id, contact.id));
	}

	const idOf = new Map([...existing, ...fresh].map((contact) => [contact.email, contact.id]));
	const tagId = new Map((await ensureTags(db, userId, [...options.labels, ...[...rows.values()].flatMap((row) => row.labels)])).map((tag) => [tag.nameKey, tag.id]));
	const links = [...rows.values()].flatMap((row) => uniqueNames([...row.labels, ...options.labels], CONTACT_LIMITS.tag)
		.map((name) => ({ contactId: idOf.get(row.email)!, tagId: tagId.get(nameKey(name))!, createdAt: now })));
	for (const part of chunks(links, 25)) await db.insert(contactTagLinks).values(part).onConflictDoNothing();
	const lists = await ensureLists(db, userId, options.lists);
	if (lists.length) await addListMembers(db, [...idOf.values()], lists.map((list) => list.id));
	return { created: fresh.length, updated: Math.min(input.length, CONTACT_LIMITS.importRows) - fresh.length };
}

// ---- Reading ----

function toView(row: ContactRecord, tagIds: string[], listIds: string[]): ContactBookView {
	return {
		id: row.id,
		email: row.email,
		name: row.displayName,
		phone: row.phone,
		company: row.company,
		notes: row.notes,
		origin: row.origin,
		externalId: row.externalId,
		saved: row.source === "manual",
		source: row.source,
		blocked: row.blocked,
		hasAvatar: !!row.avatarKey,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
		lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
		tagIds,
		listIds,
	};
}

async function attachLinks(db: Db, rows: ContactRecord[]): Promise<ContactBookView[]> {
	if (!rows.length) return [];
	const ids = rows.map((row) => row.id);
	const tagLinks: { contactId: string; tagId: string }[] = [];
	const members: { contactId: string; listId: string }[] = [];
	for (const part of chunks(ids)) {
		tagLinks.push(...await db.select({ contactId: contactTagLinks.contactId, tagId: contactTagLinks.tagId }).from(contactTagLinks).where(inArray(contactTagLinks.contactId, part)));
		members.push(...await db.select({ contactId: contactListMembers.contactId, listId: contactListMembers.listId }).from(contactListMembers).where(inArray(contactListMembers.contactId, part)));
	}
	return rows.map((row) => toView(
		row,
		tagLinks.filter((link) => link.contactId === row.id).map((link) => link.tagId),
		members.filter((member) => member.contactId === row.id).map((member) => member.listId),
	));
}

export type ContactQuery = {
	search?: string;
	tagId?: string;
	listId?: string;
	/** "saved" (default) hides addresses only collected from mail. */
	scope?: "saved" | "all";
	limit?: number;
	offset?: number;
};

function contactConditions(db: Db, userId: string, query: ContactQuery): SQL {
	const conditions: (SQL | undefined)[] = [eq(contacts.userId, userId)];
	if (query.scope !== "all") conditions.push(eq(contacts.source, "manual"));
	const search = query.search?.trim().toLowerCase().slice(0, 200);
	if (search) {
		const pattern = `%${escapeLike(search)}%`;
		const like = (column: AnyColumn) => sql`lower(${column}) like ${pattern} escape '!'`;
		conditions.push(or(like(contacts.email), like(contacts.displayName), like(contacts.company), like(contacts.phone)));
	}
	if (query.tagId) conditions.push(inArray(contacts.id, db.select({ id: contactTagLinks.contactId }).from(contactTagLinks).where(eq(contactTagLinks.tagId, query.tagId))));
	if (query.listId) conditions.push(inArray(contacts.id, db.select({ id: contactListMembers.contactId }).from(contactListMembers).where(eq(contactListMembers.listId, query.listId))));
	return and(...conditions)!;
}

export async function listContacts(db: Db, userId: string, query: ContactQuery): Promise<ContactPage> {
	const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
	const offset = Math.max(query.offset ?? 0, 0);
	const where = contactConditions(db, userId, query);
	const [{ total }] = await db.select({ total: count() }).from(contacts).where(where);
	const rows = await db.select().from(contacts).where(where).orderBy(desc(contacts.createdAt), asc(contacts.email)).limit(limit).offset(offset);
	return { contacts: await attachLinks(db, rows), total: Number(total), limit, offset };
}

/** Every matching contact (for export and campaigns), oldest first, capped at `max`. */
export async function listAllContacts(db: Db, userId: string, query: ContactQuery, max = 10_000) {
	const where = contactConditions(db, userId, query);
	const rows: ContactRecord[] = [];
	for (let offset = 0; offset < max; offset += 500) {
		const page = await db.select().from(contacts).where(where).orderBy(asc(contacts.createdAt), asc(contacts.email)).limit(Math.min(500, max - offset)).offset(offset);
		rows.push(...page);
		if (page.length < 500) break;
	}
	return rows;
}

export async function getContactView(db: Db, userId: string, id: string): Promise<ContactBookView | null> {
	const [row] = await db.select().from(contacts).where(and(eq(contacts.userId, userId), eq(contacts.id, id))).limit(1);
	if (!row) return null;
	return (await attachLinks(db, [row]))[0];
}

export async function exportContacts(db: Db, userId: string, query: ContactQuery): Promise<ContactExportRecord[]> {
	const [rows, tags, lists] = await Promise.all([
		listAllContacts(db, userId, query),
		db.select({ id: contactTags.id, name: contactTags.name }).from(contactTags).where(eq(contactTags.userId, userId)),
		db.select({ id: contactLists.id, name: contactLists.name }).from(contactLists).where(eq(contactLists.userId, userId)),
	]);
	const views = await attachLinks(db, rows);
	const tagName = new Map(tags.map((tag) => [tag.id, tag.name]));
	const listName = new Map(lists.map((list) => [list.id, list.name]));
	return views.map((view) => ({
		email: view.email,
		name: view.name,
		phone: view.phone,
		company: view.company,
		labels: view.tagIds.map((id) => tagName.get(id)).filter((name): name is string => !!name),
		lists: view.listIds.map((id) => listName.get(id)).filter((name): name is string => !!name),
		origin: view.origin,
		notes: view.notes,
		createdAt: view.createdAt,
		updatedAt: view.updatedAt,
	}));
}

/** A list's members as campaign rows; blocked contacts are left out. */
export async function contactListCampaignRows(db: Db, userId: string, listId: string) {
	const list = await getList(db, userId, listId);
	if (!list) return null;
	const rows = await listAllContacts(db, userId, { listId, scope: "all" });
	return { list, rows: rows.filter((row) => !row.blocked).map((row) => contactCampaignRow({ email: row.email, name: row.displayName, company: row.company, phone: row.phone })) };
}

// ---- Editing from the Contacts page ----

async function ownedTagIds(db: Db, userId: string, ids: string[]) {
	if (!ids.length) return [];
	const rows = await db.select({ id: contactTags.id }).from(contactTags).where(and(eq(contactTags.userId, userId), inArray(contactTags.id, ids.slice(0, ID_CHUNK))));
	return rows.map((row) => row.id);
}

async function ownedListIds(db: Db, userId: string, ids: string[]) {
	if (!ids.length) return [];
	const rows = await db.select({ id: contactLists.id }).from(contactLists).where(and(eq(contactLists.userId, userId), inArray(contactLists.id, ids.slice(0, ID_CHUNK))));
	return rows.map((row) => row.id);
}

async function ownedContactIds(db: Db, userId: string, ids: string[]) {
	const out: string[] = [];
	for (const part of chunks([...new Set(ids)])) {
		const rows = await db.select({ id: contacts.id }).from(contacts).where(and(eq(contacts.userId, userId), inArray(contacts.id, part)));
		out.push(...rows.map((row) => row.id));
	}
	return out;
}

/** Creates (no id) or replaces a contact from the form. Labels and lists are set to exactly those given. */
export async function saveContactForm(db: Db, userId: string, form: SavedContactForm, id?: string): Promise<ContactBookView> {
	const now = new Date();
	const fields = {
		displayName: form.name || null,
		phone: form.phone || null,
		company: form.company || null,
		notes: form.notes || null,
		origin: form.origin || null,
		source: "manual" as const,
		updatedAt: now,
	};
	const sameEmail = await findContactByEmail(db, userId, form.email);
	let contactId: string;
	if (id) {
		const [current] = await db.select().from(contacts).where(and(eq(contacts.userId, userId), eq(contacts.id, id))).limit(1);
		if (!current) throw new ContactBookError("Contact not found", 404);
		if (sameEmail && sameEmail.id !== id) throw new ContactBookError("Another contact already has this email", 409);
		if (current.email === form.email) {
			await db.update(contacts).set(fields).where(eq(contacts.id, id));
			contactId = id;
		} else {
			// Contact ids are derived from the address everywhere (getContactId), so a new address is a new row.
			// Kept under the old id, the next mail from the old address would collide with it.
			contactId = getContactId(userId, form.email);
			await db.insert(contacts).values({ ...current, ...fields, id: contactId, email: form.email });
			await deleteContacts(db, userId, [id]);
		}
	} else {
		if (sameEmail?.source === "manual") throw new ContactBookError("A contact with this email already exists", 409);
		if (sameEmail) {
			// The address was only collected from mail; saving it keeps its history (blocked, avatar).
			await db.update(contacts).set(fields).where(eq(contacts.id, sameEmail.id));
			contactId = sameEmail.id;
		} else {
			contactId = getContactId(userId, form.email);
			await db.insert(contacts).values({ id: contactId, userId, email: form.email, ...fields, createdAt: now });
		}
	}
	const tagIds = await ownedTagIds(db, userId, form.tagIds);
	const listIds = await ownedListIds(db, userId, form.listIds);
	await db.delete(contactTagLinks).where(eq(contactTagLinks.contactId, contactId));
	await db.delete(contactListMembers).where(eq(contactListMembers.contactId, contactId));
	if (tagIds.length) await addTagLinks(db, [contactId], tagIds);
	if (listIds.length) await addListMembers(db, [contactId], listIds);
	return (await getContactView(db, userId, contactId))!;
}

/**
 * Deletes contacts with their labels and list places. A blocked sender leaves the address book too, but
 * its row stays as an address seen in mail: the block lives there, and deleting it would unblock them.
 */
export async function deleteContacts(db: Db, userId: string, ids: string[]) {
	const owned = await ownedContactIds(db, userId, ids);
	for (const part of chunks(owned)) {
		await db.delete(contactTagLinks).where(inArray(contactTagLinks.contactId, part));
		await db.delete(contactListMembers).where(inArray(contactListMembers.contactId, part));
		await db.update(contacts)
			.set({ source: "inbound", phone: null, company: null, notes: null, origin: null, externalId: null, updatedAt: null })
			.where(and(eq(contacts.userId, userId), inArray(contacts.id, part), eq(contacts.blocked, true)));
		await db.delete(contacts).where(and(eq(contacts.userId, userId), inArray(contacts.id, part), eq(contacts.blocked, false)));
	}
	return owned.length;
}

export type BulkContactChange = { addTagIds?: string[]; removeTagIds?: string[]; addListIds?: string[]; removeListIds?: string[] };

export async function changeContacts(db: Db, userId: string, ids: string[], change: BulkContactChange) {
	const owned = await ownedContactIds(db, userId, ids);
	if (!owned.length) return 0;
	const addTagIds = await ownedTagIds(db, userId, change.addTagIds ?? []);
	const removeTagIds = await ownedTagIds(db, userId, change.removeTagIds ?? []);
	const addListIds = await ownedListIds(db, userId, change.addListIds ?? []);
	const removeListIds = await ownedListIds(db, userId, change.removeListIds ?? []);
	for (const part of chunks(owned, 40)) {
		if (addTagIds.length) await addTagLinks(db, part, addTagIds);
		if (removeTagIds.length) await db.delete(contactTagLinks).where(and(inArray(contactTagLinks.contactId, part), inArray(contactTagLinks.tagId, removeTagIds)));
		if (addListIds.length) await addListMembers(db, part, addListIds);
		if (removeListIds.length) await db.delete(contactListMembers).where(and(inArray(contactListMembers.contactId, part), inArray(contactListMembers.listId, removeListIds)));
	}
	// Labelling or listing an address collected from mail saves it as a contact.
	if (addTagIds.length || addListIds.length) {
		for (const part of chunks(owned)) await db.update(contacts).set({ source: "manual", updatedAt: new Date() }).where(and(inArray(contacts.id, part), sql`${contacts.source} <> 'manual'`));
	}
	return owned.length;
}

// ---- Labels ----

export async function listTags(db: Db, userId: string): Promise<ContactTagView[]> {
	await ensureTags(db, userId, BUILT_IN_TAGS.map((tag) => tag.name));
	const rows = await db
		.select({ id: contactTags.id, name: contactTags.name, style: contactTags.style, count: count(contactTagLinks.contactId) })
		.from(contactTags)
		.leftJoin(contactTagLinks, eq(contactTagLinks.tagId, contactTags.id))
		.where(eq(contactTags.userId, userId))
		.groupBy(contactTags.id, contactTags.name, contactTags.style)
		.orderBy(asc(contactTags.name));
	const builtIn = new Set(BUILT_IN_TAGS.map((tag) => tag.name.toLowerCase()));
	return rows
		.map((row) => ({ id: row.id, name: row.name, style: row.style as ContactTagStyle, count: Number(row.count), builtIn: builtIn.has(row.name.toLowerCase()) }))
		.sort((a, b) => Number(b.builtIn) - Number(a.builtIn) || a.name.localeCompare(b.name));
}

export async function createTag(db: Db, userId: string, name: string, style?: ContactTagStyle) {
	const clean = cleanName(name, CONTACT_LIMITS.tag);
	if (!clean) throw new ContactBookError("Enter a label name", 400);
	const [existing] = await db.select({ id: contactTags.id }).from(contactTags).where(and(eq(contactTags.userId, userId), eq(contactTags.nameKey, nameKey(clean)))).limit(1);
	if (existing) throw new ContactBookError("A label with this name already exists", 409);
	const id = newId("ctag");
	await db.insert(contactTags).values({ id, userId, name: clean, nameKey: nameKey(clean), style: style ?? defaultTagStyle(clean), createdAt: new Date() });
	return id;
}

export async function updateTag(db: Db, userId: string, id: string, change: { name?: string; style?: ContactTagStyle }) {
	const [tag] = await db.select().from(contactTags).where(and(eq(contactTags.userId, userId), eq(contactTags.id, id))).limit(1);
	if (!tag) throw new ContactBookError("Label not found", 404);
	const patch: Partial<typeof contactTags.$inferInsert> = {};
	if (change.style) patch.style = change.style;
	if (change.name !== undefined) {
		const clean = cleanName(change.name, CONTACT_LIMITS.tag);
		if (!clean) throw new ContactBookError("Enter a label name", 400);
		const [other] = await db.select({ id: contactTags.id }).from(contactTags).where(and(eq(contactTags.userId, userId), eq(contactTags.nameKey, nameKey(clean)))).limit(1);
		if (other && other.id !== id) throw new ContactBookError("A label with this name already exists", 409);
		patch.name = clean;
		patch.nameKey = nameKey(clean);
	}
	if (Object.keys(patch).length) await db.update(contactTags).set(patch).where(eq(contactTags.id, id));
}

export async function deleteTag(db: Db, userId: string, id: string) {
	const [tag] = await db.select({ id: contactTags.id }).from(contactTags).where(and(eq(contactTags.userId, userId), eq(contactTags.id, id))).limit(1);
	if (!tag) throw new ContactBookError("Label not found", 404);
	await db.delete(contactTagLinks).where(eq(contactTagLinks.tagId, id));
	await db.delete(contactTags).where(eq(contactTags.id, id));
}

// ---- Lists ----

export async function getList(db: Db, userId: string, id: string) {
	const [list] = await db.select().from(contactLists).where(and(eq(contactLists.userId, userId), eq(contactLists.id, id))).limit(1);
	return list ?? null;
}

export async function listLists(db: Db, userId: string): Promise<ContactListView[]> {
	const rows = await db
		.select({ id: contactLists.id, name: contactLists.name, updatedAt: contactLists.updatedAt, count: count(contactListMembers.contactId) })
		.from(contactLists)
		.leftJoin(contactListMembers, eq(contactListMembers.listId, contactLists.id))
		.where(eq(contactLists.userId, userId))
		.groupBy(contactLists.id, contactLists.name, contactLists.updatedAt)
		.orderBy(asc(contactLists.name));
	return rows.map((row) => ({ id: row.id, name: row.name, count: Number(row.count), updatedAt: row.updatedAt.toISOString() }));
}

export async function createList(db: Db, userId: string, name: string) {
	const clean = cleanName(name, CONTACT_LIMITS.list);
	if (!clean) throw new ContactBookError("Enter a list name", 400);
	const [existing] = await db.select({ id: contactLists.id }).from(contactLists).where(and(eq(contactLists.userId, userId), eq(contactLists.nameKey, nameKey(clean)))).limit(1);
	if (existing) throw new ContactBookError("A list with this name already exists", 409);
	const id = newId("clist");
	const now = new Date();
	await db.insert(contactLists).values({ id, userId, name: clean, nameKey: nameKey(clean), createdAt: now, updatedAt: now });
	return id;
}

export async function updateList(db: Db, userId: string, id: string, change: { name?: string }) {
	const list = await getList(db, userId, id);
	if (!list) throw new ContactBookError("List not found", 404);
	const patch: Partial<typeof contactLists.$inferInsert> = { updatedAt: new Date() };
	if (change.name !== undefined) {
		const clean = cleanName(change.name, CONTACT_LIMITS.list);
		if (!clean) throw new ContactBookError("Enter a list name", 400);
		const [other] = await db.select({ id: contactLists.id }).from(contactLists).where(and(eq(contactLists.userId, userId), eq(contactLists.nameKey, nameKey(clean)))).limit(1);
		if (other && other.id !== id) throw new ContactBookError("A list with this name already exists", 409);
		patch.name = clean;
		patch.nameKey = nameKey(clean);
	}
	await db.update(contactLists).set(patch).where(eq(contactLists.id, id));
}

export async function deleteList(db: Db, userId: string, id: string) {
	const list = await getList(db, userId, id);
	if (!list) throw new ContactBookError("List not found", 404);
	await db.delete(contactListMembers).where(eq(contactListMembers.listId, id));
	await db.delete(contactLists).where(eq(contactLists.id, id));
}
