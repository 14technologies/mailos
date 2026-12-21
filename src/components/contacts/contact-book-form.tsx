"use client";

import { useState, type FormEvent } from "react";
import { Loader2 } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CONTACT_LIMITS } from "@/lib/contacts/book-utils";
import type { ContactBookView, SavedContactForm } from "@/lib/contacts/book-types";
import { contactRequest, useContactGroups, useRefreshContacts } from "./contact-book-client";
import { ContactTagChip } from "./contact-tag-chip";

const toggled = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]);

/** Adds a contact, or edits the one given. */
export function ContactBookForm({ contact, onSaved }: { contact?: ContactBookView; onSaved: (contact: ContactBookView) => void }) {
	const { t } = useLanguage();
	const groups = useContactGroups(t("contacts.loadFailed"));
	const refresh = useRefreshContacts();
	const [form, setForm] = useState<SavedContactForm>({
		email: contact?.email ?? "",
		name: contact?.name ?? "",
		phone: contact?.phone ?? "",
		company: contact?.company ?? "",
		notes: contact?.notes ?? "",
		origin: contact?.origin ?? "",
		tagIds: contact?.tagIds ?? [],
		listIds: contact?.listIds ?? [],
	});
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const update = (patch: Partial<SavedContactForm>) => setForm((current) => ({ ...current, ...patch }));

	async function submit(event: FormEvent) {
		event.preventDefault();
		setSaving(true);
		setError(null);
		try {
			const saved = await contactRequest<{ contact: ContactBookView }>(contact ? `book/${encodeURIComponent(contact.id)}` : "book", t("contacts.saveFailed"), { method: contact ? "PUT" : "POST", body: form });
			// First, so a page showing the contact follows its new id before the old one is looked up again.
			onSaved(saved.contact);
			await refresh();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("contacts.saveFailed"));
		} finally {
			setSaving(false);
		}
	}

	return (
		<form onSubmit={submit} className="space-y-5">
			<div className="grid gap-4 sm:grid-cols-2">
				<div className="space-y-1.5">
					<Label htmlFor="contact-name">{t("contact.name")}</Label>
					<Input id="contact-name" value={form.name} onChange={(event) => update({ name: event.target.value })} maxLength={CONTACT_LIMITS.name} autoComplete="off" />
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="contact-email">{t("contact.email")}</Label>
					<Input id="contact-email" type="email" required value={form.email} onChange={(event) => update({ email: event.target.value })} maxLength={CONTACT_LIMITS.email} autoComplete="off" />
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="contact-phone">{t("contacts.phone")}</Label>
					<Input id="contact-phone" type="tel" value={form.phone} onChange={(event) => update({ phone: event.target.value })} maxLength={CONTACT_LIMITS.phone} autoComplete="off" />
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="contact-company">{t("contacts.company")}</Label>
					<Input id="contact-company" value={form.company} onChange={(event) => update({ company: event.target.value })} maxLength={CONTACT_LIMITS.company} autoComplete="off" />
				</div>
				<div className="space-y-1.5 sm:col-span-2">
					<Label htmlFor="contact-origin">{t("contact.source")}</Label>
					<Input id="contact-origin" value={form.origin} onChange={(event) => update({ origin: event.target.value })} maxLength={CONTACT_LIMITS.origin} placeholder={t("contacts.sourcePlaceholder")} autoComplete="off" />
				</div>
				<div className="space-y-1.5 sm:col-span-2">
					<Label htmlFor="contact-notes">{t("contacts.notes")}</Label>
					<Textarea id="contact-notes" rows={5} value={form.notes} onChange={(event) => update({ notes: event.target.value })} maxLength={CONTACT_LIMITS.notes} />
				</div>
			</div>
			<fieldset>
				<legend className="mb-2 text-sm font-medium text-neutral-800">{t("contacts.labels")}</legend>
				<div className="flex flex-wrap gap-x-4 gap-y-2">
					{groups.tags.map((tag) => (
						<label key={tag.id} className="flex cursor-pointer items-center gap-2">
							<Checkbox checked={form.tagIds.includes(tag.id)} onChange={() => update({ tagIds: toggled(form.tagIds, tag.id) })} />
							<ContactTagChip name={tag.name} style={tag.style} />
						</label>
					))}
				</div>
			</fieldset>
			{groups.lists.length > 0 && (
				<fieldset>
					<legend className="mb-2 text-sm font-medium text-neutral-800">{t("contacts.lists")}</legend>
					<div className="flex flex-wrap gap-x-4 gap-y-2">
						{groups.lists.map((list) => (
							<label key={list.id} className="flex cursor-pointer items-center gap-2 text-sm text-neutral-800">
								<Checkbox checked={form.listIds.includes(list.id)} onChange={() => update({ listIds: toggled(form.listIds, list.id) })} />
								{list.name}
							</label>
						))}
					</div>
				</fieldset>
			)}
			{error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
			<Button type="submit" disabled={saving || !form.email.trim()}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{saving ? t("common.saving") : t("common.save")}</Button>
		</form>
	);
}
