"use client";

import { useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { LicenseView } from "./types";
import { runLicenseAction } from "./utils";

export function DeactivateDialog({ license, disabled, onDeactivated }: { license: LicenseView; disabled: boolean; onDeactivated: () => void }) {
	const { t } = useLanguage();
	const [open, setOpen] = useState(false);
	const [licenseKey, setLicenseKey] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function submit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setBusy(true);
		setError(null);
		try {
			await runLicenseAction("deactivate", licenseKey);
			setLicenseKey("");
			setOpen(false);
			onDeactivated();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("licenses.requestFailed"));
		} finally {
			setBusy(false);
		}
	}

	return (
		<Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null); }}>
			<DialogTrigger asChild>
				<Button type="button" variant="outline" className="max-md:h-11" disabled={disabled}>{t("licenses.deactivate")}</Button>
			</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{t("licenses.deactivateTitle")}</DialogTitle>
					<DialogDescription>{t("licenses.deactivateBody")}</DialogDescription>
				</DialogHeader>
				<form onSubmit={submit} className="space-y-4">
					{license.keySaved && !error ? (
						<p className="text-sm text-neutral-700">{t("licenses.deactivateFrees")}</p>
					) : (
						<div className="space-y-2">
							<Label htmlFor="deactivate-key">{t("licenses.licenseKey")}</Label>
							<Input id="deactivate-key" type="password" autoComplete="off" className="max-md:h-11" value={licenseKey} onChange={(event) => setLicenseKey(event.target.value)} aria-describedby="deactivate-key-hint" disabled={busy} />
							<p id="deactivate-key-hint" className="text-sm text-neutral-500">{t("licenses.deactivateKeyHint")}</p>
						</div>
					)}
					{error && <p role="alert" className="text-sm text-red-700">{error}</p>}
					<div className="flex flex-wrap justify-end gap-2">
						<DialogClose asChild><Button type="button" variant="outline" className="max-md:h-11" disabled={busy}>{t("common.cancel")}</Button></DialogClose>
						<Button type="submit" variant="destructive" className="max-md:h-11" disabled={busy}>{busy ? t("licenses.deactivating") : t("licenses.deactivateShort")}</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}
