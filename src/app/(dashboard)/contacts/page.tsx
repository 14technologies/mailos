"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Download, Loader2, Megaphone, Plus, Search, Trash2, Upload, Users } from "@/components/icons";
import { contactRequest, useContactGroups, useRefreshContacts } from "@/components/contacts/contact-book-client";
import { ContactImportDialog } from "@/components/contacts/contact-import-dialog";
import { ContactManageDialog } from "@/components/contacts/contact-manage-dialog";
import { ContactTagChip } from "@/components/contacts/contact-tag-chip";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { ContactPage } from "@/lib/contacts/book-types";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 50;

export default function ContactsPage() {
	const { t } = useLanguage();
	const refresh = useRefreshContacts();
	const { tags, lists, error: groupError } = useContactGroups(t("contacts.loadFailed"));
	const [typed, setTyped] = useState("");
	const [search, setSearch] = useState("");
	const [tag, setTag] = useState("");
	const [list, setList] = useState("");
	const [showAll, setShowAll] = useState(false);
	const [page, setPage] = useState(0);
	const [selected, setSelected] = useState<string[]>([]);
	const [managing, setManaging] = useState(false);
	const [importing, setImporting] = useState(false);
	const [working, setWorking] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		const timer = window.setTimeout(() => { setSearch(typed.trim()); setPage(0); setSelected([]); }, 250);
		return () => window.clearTimeout(timer);
	}, [typed]);

	const filters = new URLSearchParams({ ...(search && { search }), ...(tag && { tag }), ...(list && { list }), ...(showAll && { scope: "all" }) }).toString();
	const { data, isFetching, error: loadError } = useQuery({
		queryKey: ["contacts", filters, page],
		queryFn: () => contactRequest<ContactPage>(`book?${filters}&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`, t("contacts.loadFailed")),
		placeholderData: keepPreviousData,
	});
	const contacts = data?.contacts ?? [];
	const total = data?.total ?? 0;
	const filtered = !!(search || tag || list);
	const allSelected = contacts.length > 0 && contacts.every((contact) => selected.includes(contact.id));

	/** Every filter change starts again at the first page with nothing selected. */
	function filter(change: () => void) {
		change();
		setPage(0);
		setSelected([]);
	}

	async function bulk(body: Record<string, unknown>) {
		setWorking(true);
		setError(null);
		try {
			await contactRequest("book/bulk", t("contacts.saveFailed"), { method: "POST", body: { ids: selected, ...body } });
			setSelected([]);
			if (body.delete || body.removeTagIds || body.removeListIds) setPage(0);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("contacts.saveFailed"));
		} finally {
			setWorking(false);
			await refresh();
		}
	}

	const message = error ?? loadError?.message ?? groupError?.message;

	return (
		<div className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8">
			<div className="mb-6 flex flex-wrap items-start justify-between gap-3">
				<div>
					<h1 className="text-2xl font-semibold text-neutral-900">{t("navigation.contacts")}</h1>
					<p className="mt-1 text-sm text-neutral-600">{t("contacts.intro")}</p>
				</div>
				<div className="flex flex-wrap gap-2">
					<Button type="button" variant="outline" onClick={() => setImporting(true)}><Upload className="h-4 w-4" />{t("contacts.import")}</Button>
					<Button asChild variant="outline"><a href={`/api/contacts/book/export?${filters}${filters ? "&" : ""}format=xlsx`} download><Download className="h-4 w-4" />{t("contacts.exportExcel")}</a></Button>
					<Button asChild variant="outline"><a href={`/api/contacts/book/export?${filters}`} download><Download className="h-4 w-4" />{t("contacts.export")}</a></Button>
					<Button asChild><Link href="/contacts/new"><Plus className="h-4 w-4" />{t("contacts.new")}</Link></Button>
				</div>
			</div>

			<div className="mb-3 flex flex-wrap items-center gap-2">
				<div className="relative min-w-56 flex-1">
					<Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
					<Input type="search" className="pl-9" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder={t("contacts.search")} aria-label={t("contacts.search")} />
				</div>
				<Select aria-label={t("contacts.lists")} containerClassName="h-10 max-w-56" value={list} onChange={(event) => filter(() => setList(event.target.value))}>
					<option value="">{t("contacts.allLists")}</option>
					{lists.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.count})</option>)}
				</Select>
				<Button type="button" variant="ghost" onClick={() => setManaging(true)}>{t("contacts.manage")}</Button>
			</div>
			<div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label={t("contacts.labels")}>
				<button type="button" aria-pressed={!tag} onClick={() => filter(() => setTag(""))} className={cn("rounded-full px-3 py-1 text-sm", !tag ? "bg-neutral-900 text-white" : "text-neutral-700 hover:bg-neutral-100")}>{t("campaigns.filter.all")}</button>
				{tags.map((item) => (
					<button key={item.id} type="button" aria-pressed={tag === item.id} onClick={() => filter(() => setTag(tag === item.id ? "" : item.id))} className={cn("flex items-center gap-1 rounded-full p-0.5 pr-2 text-xs tabular-nums text-neutral-600 hover:bg-neutral-100", tag === item.id && "bg-neutral-100 ring-2 ring-neutral-900")}>
						<ContactTagChip name={item.name} style={item.style} />{item.count}
					</button>
				))}
				<label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-700 sm:ml-auto">
					<Checkbox checked={showAll} onChange={(event) => filter(() => setShowAll(event.target.checked))} />{t("contacts.includeMail")}
				</label>
			</div>

			{message && <p role="alert" className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{message}</p>}

			{contacts.length > 0 && (
				<div className="mb-2 flex min-h-11 flex-wrap items-center gap-2 px-4 text-sm text-neutral-600">
					<Checkbox aria-label={t("contacts.selectAll")} checked={allSelected} onChange={() => setSelected(allSelected ? [] : contacts.map((contact) => contact.id))} />
					{selected.length === 0 ? (
						<>
							<span className="ml-2">{t("contacts.count", { count: total })}</span>
							{list && <Button asChild size="sm" variant="outline" className="ml-auto"><Link href={`/campaigns/new?list=${encodeURIComponent(list)}`}><Megaphone className="h-4 w-4" />{t("contacts.emailList")}</Link></Button>}
						</>
					) : (
						<>
							<span className="ml-2 mr-2 font-medium text-neutral-900">{t("common.selectedCount", { count: selected.length })}</span>
							<Select aria-label={t("contacts.addLabel")} containerClassName="h-9" value="" disabled={working} onChange={(event) => void bulk({ addTagIds: [event.target.value] })}>
								<option value="" disabled>{t("contacts.addLabel")}</option>
								{tags.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
							</Select>
							<Select aria-label={t("contacts.addToList")} containerClassName="h-9" value="" disabled={working || !lists.length} onChange={(event) => void bulk({ addListIds: [event.target.value] })}>
								<option value="" disabled>{t("contacts.addToList")}</option>
								{lists.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
							</Select>
							{tag && <Button type="button" size="sm" variant="outline" disabled={working} onClick={() => void bulk({ removeTagIds: [tag] })}>{t("contacts.removeLabel")}</Button>}
							{list && <Button type="button" size="sm" variant="outline" disabled={working} onClick={() => void bulk({ removeListIds: [list] })}>{t("contacts.removeFromList")}</Button>}
							<Button type="button" size="sm" variant="outline" disabled={working} onClick={() => { if (window.confirm(t("contacts.deleteSelectedConfirm", { count: selected.length }))) void bulk({ delete: true }); }}><Trash2 className="h-4 w-4" />{t("common.delete")}</Button>
						</>
					)}
				</div>
			)}

			{!data && !loadError && <div className="flex justify-center py-16 text-neutral-500"><Loader2 className="h-6 w-6 animate-spin" aria-label={t("common.loading")} /></div>}

			{data && !contacts.length && (filtered ? (
				<p className="rounded-2xl border border-dashed border-neutral-300 px-6 py-14 text-center text-sm text-neutral-600">{t("contacts.noMatch")}</p>
			) : (
				<div className="rounded-2xl border border-dashed border-neutral-300 px-6 py-14 text-center">
					<Users className="mx-auto h-10 w-10 text-teal-700" />
					<h2 className="mt-4 text-lg font-semibold text-neutral-900">{t("contacts.emptyTitle")}</h2>
					<p className="mx-auto mt-2 max-w-md text-sm text-neutral-600">{t("contacts.emptyBody")}</p>
				</div>
			))}

			{contacts.length > 0 && (
				<ul className={cn("divide-y divide-neutral-200 overflow-hidden rounded-2xl border border-neutral-200", isFetching && "opacity-70")}>
					{contacts.map((contact) => (
						<li key={contact.id} className="flex items-center gap-3 px-4 hover:bg-neutral-50">
							<Checkbox aria-label={contact.name || contact.email} checked={selected.includes(contact.id)} onChange={() => setSelected((current) => (current.includes(contact.id) ? current.filter((id) => id !== contact.id) : [...current, contact.id]))} />
							<Link href={`/contacts/${encodeURIComponent(contact.id)}`} className="min-w-0 flex-1 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900">
								<span className="flex flex-wrap items-center gap-x-2 gap-y-1">
									<span className="min-w-0 truncate font-medium text-neutral-900">{contact.name || contact.email}</span>
									{tags.filter((item) => contact.tagIds.includes(item.id)).map((item) => <ContactTagChip key={item.id} name={item.name} style={item.style} />)}
								</span>
								<span className="mt-0.5 block truncate text-sm text-neutral-600">{[contact.name && contact.email, contact.company, contact.phone].filter(Boolean).join(" · ")}</span>
							</Link>
						</li>
					))}
				</ul>
			)}

			{total > PAGE_SIZE && (
				<div className="mt-4 flex justify-end gap-2">
					<Button type="button" size="sm" variant="outline" disabled={page === 0} onClick={() => { setPage(page - 1); setSelected([]); }}>{t("campaigns.preview.previous")}</Button>
					<Button type="button" size="sm" variant="outline" disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => { setPage(page + 1); setSelected([]); }}>{t("campaigns.preview.next")}</Button>
				</div>
			)}

			<ContactManageDialog open={managing} onOpenChange={setManaging} tags={tags} lists={lists} />
			<ContactImportDialog open={importing} onOpenChange={setImporting} tags={tags} lists={lists} />
		</div>
	);
}
