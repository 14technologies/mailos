"use client";

import { useMemo, useState, type ChangeEvent } from "react";
import { FileSpreadsheet, Loader2, Upload } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { readSpreadsheet, type SheetData } from "@/lib/campaigns/spreadsheet";
import { CONTACT_LIMITS, guessImportColumns, importRowToContact, type ContactImportRow } from "@/lib/contacts/book-utils";
import type { ContactListView, ContactTagView } from "@/lib/contacts/book-types";
import { contactRequest, useRefreshContacts } from "./contact-book-client";

type Result = { created: number; updated: number; skipped: number };

/** Reads a CSV or Excel file in the browser and saves its rows in chunks. */
export function ContactImportDialog({ open, onOpenChange, tags, lists }: { open: boolean; onOpenChange: (open: boolean) => void; tags: ContactTagView[]; lists: ContactListView[] }) {
	const { t } = useLanguage();
	const refresh = useRefreshContacts();
	const [fileName, setFileName] = useState("");
	const [sheet, setSheet] = useState<SheetData | null>(null);
	const [emailColumn, setEmailColumn] = useState("");
	const [label, setLabel] = useState("");
	const [list, setList] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [done, setDone] = useState<number | null>(null);
	const [result, setResult] = useState<Result | null>(null);
	const busy = done !== null;

	const rows = useMemo(() => {
		if (!sheet) return [];
		const columns = { ...guessImportColumns(sheet.columns, sheet.rows), email: emailColumn };
		return sheet.rows.map((row) => importRowToContact(row, columns)).filter((row): row is ContactImportRow => !!row);
	}, [sheet, emailColumn]);

	function reset() {
		setSheet(null); setFileName(""); setResult(null); setError(null); setLabel(""); setList("");
	}

	async function choose(event: ChangeEvent<HTMLInputElement>) {
		const file = event.target.files?.[0];
		event.target.value = "";
		if (!file) return;
		setError(null);
		setResult(null);
		try {
			const data = await readSpreadsheet(file);
			if (!data.rows.length) throw new Error("empty");
			setSheet(data);
			setEmailColumn(guessImportColumns(data.columns, data.rows).email);
			setFileName(file.name);
		} catch (cause) {
			const code = cause instanceof Error ? cause.message : "";
			setError(code === "old-excel" ? t("campaigns.file.oldExcel") : code === "empty" ? t("campaigns.file.empty") : t("campaigns.file.unreadable"));
		}
	}

	async function run() {
		if (!sheet) return;
		const total: Result = { created: 0, updated: 0, skipped: sheet.rows.length - rows.length };
		setError(null);
		setDone(0);
		try {
			for (let start = 0; start < rows.length; start += CONTACT_LIMITS.importRows) {
				const part = rows.slice(start, start + CONTACT_LIMITS.importRows);
				const saved = await contactRequest<Result>("book/import", t("contacts.saveFailed"), { method: "POST", body: { rows: part, labels: label ? [label] : [], lists: list ? [list] : [] } });
				total.created += saved.created;
				total.updated += saved.updated;
				total.skipped += saved.skipped;
				setDone(start + part.length);
			}
			setResult(total);
			setSheet(null);
		} catch (cause) {
			// Rows saved before the failure stay; running the file again updates them instead of duplicating.
			setError(cause instanceof Error ? cause.message : t("contacts.saveFailed"));
		} finally {
			setDone(null);
			await refresh();
		}
	}

	return (
		<Dialog open={open} onOpenChange={(next) => { if (busy) return; if (!next) reset(); onOpenChange(next); }}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{t("contacts.import")}</DialogTitle>
					<DialogDescription>{t("contacts.importHint")}</DialogDescription>
				</DialogHeader>
				<div className="space-y-4">
					<label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-neutral-300 px-4 py-6 text-center text-sm text-neutral-700 focus-within:border-teal-600 hover:border-neutral-500">
						{sheet ? <FileSpreadsheet className="h-7 w-7 text-teal-700" /> : <Upload className="h-7 w-7 text-neutral-500" />}
						<span>{sheet ? <><span className="font-medium">{fileName}</span> · {t("campaigns.file.rows", { count: sheet.rows.length })}</> : t("campaigns.file.choose")}</span>
						<input type="file" className="sr-only" disabled={busy} accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => void choose(event)} />
					</label>
					{sheet && (
						<>
							<div className="space-y-1.5">
								<Label htmlFor="import-email">{t("campaigns.column.email")}</Label>
								<Select id="import-email" containerClassName="flex h-10 w-full" value={emailColumn} disabled={busy} onChange={(event) => setEmailColumn(event.target.value)}>
									{sheet.columns.map((column) => <option key={column} value={column}>{column}</option>)}
								</Select>
								<p className="text-xs text-neutral-600">{t("contacts.importReady", { count: rows.length })}{sheet.rows.length > rows.length && <> · {t("campaigns.check.invalid", { count: sheet.rows.length - rows.length })}</>}</p>
							</div>
							<div className="grid gap-4 sm:grid-cols-2">
								<div className="space-y-1.5">
									<Label htmlFor="import-label">{t("contacts.addLabel")}</Label>
									<Select id="import-label" containerClassName="flex h-10 w-full" value={label} disabled={busy} onChange={(event) => setLabel(event.target.value)}>
										<option value="">{t("common.none")}</option>
										{tags.map((tag) => <option key={tag.id} value={tag.name}>{tag.name}</option>)}
									</Select>
								</div>
								<div className="space-y-1.5">
									<Label htmlFor="import-list">{t("contacts.addToList")}</Label>
									<Select id="import-list" containerClassName="flex h-10 w-full" value={list} disabled={busy} onChange={(event) => setList(event.target.value)}>
										<option value="">{t("common.none")}</option>
										{lists.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}
									</Select>
								</div>
							</div>
						</>
					)}
					{error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
					{result && <p role="status" className="rounded-xl bg-green-50 px-3 py-2 text-sm text-green-800">{t("contacts.importDone", result)}</p>}
					{result
						? <Button type="button" onClick={() => { reset(); onOpenChange(false); }}>{t("common.done")}</Button>
						: <Button type="button" disabled={busy || !rows.length} onClick={() => void run()}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{busy ? t("contacts.importing", { done: done ?? 0, total: rows.length }) : t("contacts.import")}</Button>}
				</div>
			</DialogContent>
		</Dialog>
	);
}
