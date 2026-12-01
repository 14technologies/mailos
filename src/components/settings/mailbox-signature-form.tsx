"use client";

import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { useLanguage } from "@/components/language-provider";
import { useSelectedMailbox } from "@/components/mailbox-provider";
import { isHtmlSignature, signatureToHtml } from "@/components/compose/rich-text-utils";
import { EmailHtmlRenderer } from "@/components/messages/email-html-renderer";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { updateMailboxSignature } from "./utils";

type Mode = "text" | "html";

/**
 * Per-inbox signature, like Gmail's: plain text or pasted HTML, with a live preview of exactly
 * what recipients will see. It is added to new messages, replies and forwards from this inbox.
 * HTML is cleaned in the browser for the preview and again on the server when saved.
 */
export function MailboxSignatureForm() {
	const { t } = useLanguage();
	const { selectedMailbox, setSelectedMailbox, isLoading } = useSelectedMailbox();
	const [signature, setSignature] = useState("");
	const [savedSignature, setSavedSignature] = useState("");
	const [mode, setMode] = useState<Mode>("text");
	const [status, setStatus] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		const nextSignature = selectedMailbox?.signature ?? "";
		setSignature(nextSignature);
		setSavedSignature(nextSignature);
		setMode(isHtmlSignature(nextSignature) ? "html" : "text");
		setStatus(null);
	}, [selectedMailbox?.id, selectedMailbox?.signature]);

	const previewHtml = useMemo(() => signatureToHtml(signature), [signature]);
	const hasUnsafeMarkup = mode === "html" && /<script|\son[a-z]+\s*=|javascript:/i.test(signature);

	async function save(value: string) {
		if (!selectedMailbox) return;
		setSaving(true);
		setStatus(null);
		try {
			const saved = await updateMailboxSignature(selectedMailbox.id, value);
			setSignature(saved);
			setSavedSignature(saved);
			setSelectedMailbox({ ...selectedMailbox, signature: saved });
			setStatus(t("common.saved"));
		} catch (error) {
			setStatus(error instanceof Error ? error.message : t("settings.signature.failed"));
		} finally {
			setSaving(false);
		}
	}

	if (isLoading) return <p className="text-sm text-neutral-500">{t("settings.signature.loadingInbox")}</p>;
	if (!selectedMailbox) return <p className="text-sm text-neutral-500">{t("settings.signature.selectInbox")}</p>;

	const address = `${selectedMailbox.localPart}@${selectedMailbox.hostname}`;
	const canManage = selectedMailbox.permission === "full_access";
	const disabled = !canManage || saving;
	const dirty = signature.trim() !== savedSignature.trim();

	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				void save(signature);
			}}
			className="space-y-4"
		>
			<div className="space-y-2">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<Label htmlFor="mailboxSignature">{t("settings.signature.for", { address })}</Label>
					<div role="radiogroup" aria-label={t("settings.signature.format")} className="inline-flex rounded-full bg-neutral-100 p-0.5 text-xs font-medium">
						{(["text", "html"] as const).map((option) => (
							<button
								key={option}
								type="button"
								role="radio"
								aria-checked={mode === option}
								disabled={disabled}
								onClick={() => setMode(option)}
								className={clsx("min-h-9 rounded-full px-3.5", mode === option ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-600")}
							>
								{option === "text" ? t("settings.signature.plainText") : t("settings.signature.html")}
							</button>
						))}
					</div>
				</div>
				<Textarea
					id="mailboxSignature"
					value={signature}
					onChange={(event) => {
						setSignature(event.target.value);
						setStatus(null);
					}}
					onPaste={(event) => {
						// Pasting HTML source switches to the HTML editor automatically.
						const text = event.clipboardData.getData("text/plain");
						if (mode === "text" && isHtmlSignature(text)) setMode("html");
					}}
					placeholder={mode === "html" ? t("settings.signature.htmlPlaceholder") : t("settings.signature.placeholder")}
					rows={mode === "html" ? 8 : 5}
					spellCheck={mode === "text"}
					autoCapitalize={mode === "html" ? "off" : undefined}
					autoCorrect={mode === "html" ? "off" : undefined}
					disabled={disabled}
					aria-describedby="mailboxSignatureHint"
					className={clsx("text-base sm:text-sm", mode === "html" && "font-mono text-[13px] leading-5 sm:text-xs")}
				/>
				<p id="mailboxSignatureHint" className="text-xs leading-5 text-neutral-500">
					{mode === "html" ? t("settings.signature.htmlHint") : t("settings.signature.hint")}
				</p>
				{hasUnsafeMarkup && <p className="text-xs leading-5 text-amber-700">{t("settings.signature.unsafeRemoved")}</p>}
			</div>

			<div className="space-y-2">
				<p className="text-xs font-medium uppercase tracking-wide text-neutral-500">{t("settings.signature.preview")}</p>
				<div className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-900">
					<p className="text-neutral-400">{t("settings.signature.previewBody")}</p>
					{previewHtml ? (
						<div className="mt-4 border-t border-dashed border-neutral-200 pt-3">
							<EmailHtmlRenderer html={previewHtml} autoAllowRemote className="text-sm" />
						</div>
					) : (
						<p className="mt-4 border-t border-dashed border-neutral-200 pt-3 text-neutral-400">{t("settings.signature.none")}</p>
					)}
				</div>
			</div>

			<div className="flex flex-wrap items-center gap-3">
				<Button type="submit" disabled={disabled || !dirty} className="min-h-10">
					{saving ? t("common.saving") : t("settings.signature.save")}
				</Button>
				{savedSignature && (
					<Button type="button" variant="ghost" disabled={disabled} className="min-h-10" onClick={() => void save("")}>
						{t("settings.signature.remove")}
					</Button>
				)}
				{!canManage && <p className="text-sm text-neutral-500">{t("settings.signature.needFullAccess")}</p>}
				{status && <p role="status" className="text-sm text-neutral-500">{status}</p>}
			</div>
		</form>
	);
}
