"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { authFetch } from "@/lib/auth/client";
import type { ContactListView, ContactTagView } from "@/lib/contacts/book-types";

/** Calls an address book endpoint and throws its error message, or `fallback` when it sent none. */
export async function contactRequest<T>(path: string, fallback: string, init?: { method: string; body?: unknown }): Promise<T> {
	const response = await authFetch(`/api/contacts/${path}`, {
		cache: "no-store",
		...(init && { method: init.method, headers: { "Content-Type": "application/json" }, body: init.body === undefined ? undefined : JSON.stringify(init.body) }),
	});
	const data = await response.json().catch(() => ({})) as T & { error?: string };
	if (!response.ok) throw new Error(data.error || fallback);
	return data;
}

/** The account's labels and lists, with how many contacts each has. */
export function useContactGroups(fallback: string) {
	const tags = useQuery({ queryKey: ["contact-tags"], queryFn: () => contactRequest<{ tags: ContactTagView[] }>("tags", fallback) });
	const lists = useQuery({ queryKey: ["contact-lists"], queryFn: () => contactRequest<{ lists: ContactListView[] }>("lists", fallback) });
	return { tags: tags.data?.tags ?? [], lists: lists.data?.lists ?? [], loading: tags.isLoading || lists.isLoading, error: tags.error ?? lists.error };
}

/** Reloads contacts, labels and lists after a change. */
export function useRefreshContacts() {
	const client = useQueryClient();
	return () => Promise.all(["contacts", "contact", "contact-tags", "contact-lists"].map((key) => client.invalidateQueries({ queryKey: [key] })));
}
