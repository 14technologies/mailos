"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, Loader2, Trash2 } from "@/components/icons";
import { formatDateTime } from "@/components/campaigns/campaign-ui";
import { contactRequest, useContactGroups, useRefreshContacts } from "@/components/contacts/contact-book-client";
import { ContactBookForm } from "@/components/contacts/contact-book-form";
import { ContactTagChip } from "@/components/contacts/contact-tag-chip";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import type { ContactBookView } from "@/lib/contacts/book-types";
import { contactIdFromParam } from "@/lib/contacts/book-utils";

export default function ContactPage() {
	const { t, locale } = useLanguage();
	const router = useRouter();
	const id = contactIdFromParam(useParams<{ id: string }>().id);
	const { tags } = useContactGroups(t("contacts.loadFailed"));
	const refresh = useRefreshContacts();
	const [deleteError, setDeleteError] = useState<string | null>(null);
	const { data, error } = useQuery({
		queryKey: ["contact", id],
		queryFn: () => contactRequest<{ contact: ContactBookView }>(`book/${encodeURIComponent(id)}`, t("contacts.loadFailed")),
		retry: false,
	});
	const contact = data?.contact;

	async function remove() {
		if (!contact || !window.confirm(t("contacts.deleteConfirm", { name: contact.name || contact.email }))) return;
		try {
			await contactRequest(`book/${encodeURIComponent(contact.id)}`, t("contacts.saveFailed"), { method: "DELETE" });
			router.push("/contacts");
			void refresh();
		} catch (cause) {
			setDeleteError(cause instanceof Error ? cause.message : t("contacts.saveFailed"));
		}
	}

	return (
		<div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-8">
			<Link href="/contacts" className="mb-4 inline-flex items-center gap-1.5 text-sm text-neutral-600 hover:text-neutral-900"><ArrowLeft className="h-4 w-4" />{t("navigation.contacts")}</Link>
			{(error || deleteError) && <p role="alert" className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{deleteError ?? error?.message}</p>}
			{!contact && !error && <div className="flex justify-center py-16 text-neutral-500"><Loader2 className="h-6 w-6 animate-spin" aria-label={t("common.loading")} /></div>}
			{contact && (
				<>
					<div className="mb-6 flex flex-wrap items-start justify-between gap-3">
						<div className="min-w-0">
							<div className="flex flex-wrap items-center gap-2">
								<h1 className="min-w-0 break-words text-2xl font-semibold text-neutral-900">{contact.name || contact.email}</h1>
								{tags.filter((tag) => contact.tagIds.includes(tag.id)).map((tag) => <ContactTagChip key={tag.id} name={tag.name} style={tag.style} />)}
							</div>
							<p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-neutral-600">
								<span>{t("contacts.added", { time: formatDateTime(contact.createdAt, locale) })}</span>
								{contact.updatedAt && <span>{t("contacts.updated", { time: formatDateTime(contact.updatedAt, locale) })}</span>}
							</p>
						</div>
						<Button type="button" variant="outline" onClick={() => void remove()}><Trash2 className="h-4 w-4" />{t("common.delete")}</Button>
					</div>
					{/* Remounted after each save so the fields show what was stored. */}
					<ContactBookForm key={`${contact.id}|${contact.updatedAt}`} contact={contact} onSaved={(saved) => { if (saved.id !== contact.id) router.replace(`/contacts/${encodeURIComponent(saved.id)}`); }} />
				</>
			)}
		</div>
	);
}
