import type { ContactSource } from "@/lib/email/address-types";
import type { ContactTagStyle } from "@/lib/contacts/book-utils";

export type ContactBookView = {
	id: string;
	email: string;
	name: string | null;
	phone: string | null;
	company: string | null;
	notes: string | null;
	/** Where the contact came from ("website", "import", or what the user typed). */
	origin: string | null;
	externalId: string | null;
	/** False for addresses only collected from mail. */
	saved: boolean;
	source: ContactSource;
	blocked: boolean;
	hasAvatar: boolean;
	createdAt: string;
	updatedAt: string | null;
	lastSeenAt: string | null;
	tagIds: string[];
	listIds: string[];
};

export type ContactPage = { contacts: ContactBookView[]; total: number; limit: number; offset: number };

export type ContactTagView = { id: string; name: string; style: ContactTagStyle; count: number; builtIn: boolean };

export type ContactListView = { id: string; name: string; count: number; updatedAt: string };

export type SavedContactForm = {
	email: string;
	name: string;
	phone: string;
	company: string;
	notes: string;
	origin: string;
	tagIds: string[];
	listIds: string[];
};
