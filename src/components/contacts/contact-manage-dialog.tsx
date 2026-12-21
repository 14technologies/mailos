"use client";

import { useState, type FormEvent } from "react";
import { Plus, Trash2 } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { CONTACT_LIMITS, type ContactTagStyle } from "@/lib/contacts/book-utils";
import type { ContactListView, ContactTagView } from "@/lib/contacts/book-types";
import type { TranslationKey } from "@/lib/i18n/types";
import { contactRequest, useRefreshContacts } from "./contact-book-client";
import { ContactTagChip } from "./contact-tag-chip";

const STYLE_KEYS: [ContactTagStyle, TranslationKey][] = [["accent", "contacts.style.accent"], ["default", "contacts.style.default"], ["muted", "contacts.style.muted"]];

/** Renames on Enter or when leaving the field; an empty name goes back to the saved one. */
function NameField({ name, label, maxLength, disabled, onRename }: { name: string; label: string; maxLength: number; disabled?: boolean; onRename: (name: string) => void }) {
	const [value, setValue] = useState(name);
	const commit = () => {
		const next = value.trim();
		if (!next) setValue(name);
		else if (next !== name) onRename(next);
	};
	return <Input aria-label={label} value={value} disabled={disabled} maxLength={maxLength} onChange={(event) => setValue(event.target.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} className="min-w-0 flex-1" />;
}

export function ContactManageDialog({ open, onOpenChange, tags, lists }: { open: boolean; onOpenChange: (open: boolean) => void; tags: ContactTagView[]; lists: ContactListView[] }) {
	const { t } = useLanguage();
	const refresh = useRefreshContacts();
	const [newTag, setNewTag] = useState("");
	const [newList, setNewList] = useState("");
	const [error, setError] = useState<string | null>(null);

	async function change(path: string, method: string, body?: unknown) {
		setError(null);
		try {
			await contactRequest(path, t("contacts.saveFailed"), { method, body });
			return true;
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("contacts.saveFailed"));
			return false;
		} finally {
			await refresh();
		}
	}

	async function add(event: FormEvent, path: "tags" | "lists") {
		event.preventDefault();
		const name = (path === "tags" ? newTag : newList).trim();
		if (name && await change(path, "POST", { name })) (path === "tags" ? setNewTag : setNewList)("");
	}

	const addForm = (path: "tags" | "lists", value: string, setValue: (value: string) => void, label: string) => (
		<form onSubmit={(event) => void add(event, path)} className="mt-3 flex gap-2">
			<Input aria-label={label} placeholder={label} value={value} maxLength={path === "tags" ? CONTACT_LIMITS.tag : CONTACT_LIMITS.list} onChange={(event) => setValue(event.target.value)} />
			<Button type="submit" variant="outline" disabled={!value.trim()}><Plus className="h-4 w-4" />{t("booking.editor.add")}</Button>
		</form>
	);

	return (
		<Dialog open={open} onOpenChange={(next) => { if (!next) setError(null); onOpenChange(next); }}>
			<DialogContent className="w-[min(600px,calc(100vw-32px))]">
				<DialogHeader>
					<DialogTitle>{t("contacts.manage")}</DialogTitle>
					<DialogDescription>{t("contacts.manageHint")}</DialogDescription>
				</DialogHeader>
				{error && <p role="alert" className="mb-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
				<h3 className="mb-2 text-sm font-semibold text-neutral-900">{t("contacts.labels")}</h3>
				<ul className="space-y-2">
					{tags.map((tag) => (
						<li key={tag.id} className="flex items-center gap-2">
							{/* The built-in labels keep their names: the website and the import refer to them. */}
							{tag.builtIn
								? <span className="flex min-w-0 flex-1 items-center gap-2"><ContactTagChip name={tag.name} style={tag.style} /></span>
								: <NameField key={tag.name} name={tag.name} label={t("common.name")} maxLength={CONTACT_LIMITS.tag} onRename={(name) => void change(`tags/${tag.id}`, "PATCH", { name })} />}
							<span className="w-10 shrink-0 text-right text-xs tabular-nums text-neutral-500">{tag.count}</span>
							<Select aria-label={t("contacts.style")} containerClassName="h-9 w-28 shrink-0" value={tag.style} onChange={(event) => void change(`tags/${tag.id}`, "PATCH", { style: event.target.value })}>
								{STYLE_KEYS.map(([style, key]) => <option key={style} value={style}>{t(key)}</option>)}
							</Select>
							{tag.builtIn
								? <span className="w-9 shrink-0" />
								: <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label={`${t("common.delete")}: ${tag.name}`} onClick={() => { if (window.confirm(t("contacts.deleteLabelConfirm", { name: tag.name }))) void change(`tags/${tag.id}`, "DELETE"); }}><Trash2 className="h-4 w-4" /></Button>}
						</li>
					))}
				</ul>
				{addForm("tags", newTag, setNewTag, t("contacts.newLabel"))}
				<h3 className="mb-2 mt-6 text-sm font-semibold text-neutral-900">{t("contacts.lists")}</h3>
				<ul className="space-y-2">
					{lists.map((list) => (
						<li key={list.id} className="flex items-center gap-2">
							<NameField key={list.name} name={list.name} label={t("common.name")} maxLength={CONTACT_LIMITS.list} onRename={(name) => void change(`lists/${list.id}`, "PATCH", { name })} />
							<span className="w-10 shrink-0 text-right text-xs tabular-nums text-neutral-500">{list.count}</span>
							<Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label={`${t("common.delete")}: ${list.name}`} onClick={() => { if (window.confirm(t("contacts.deleteListConfirm", { name: list.name }))) void change(`lists/${list.id}`, "DELETE"); }}><Trash2 className="h-4 w-4" /></Button>
						</li>
					))}
				</ul>
				{addForm("lists", newList, setNewList, t("contacts.newList"))}
			</DialogContent>
		</Dialog>
	);
}
