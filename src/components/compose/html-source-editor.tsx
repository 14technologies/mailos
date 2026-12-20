"use client";

import { useRef, useState } from "react";
import { Code2, Eye, MousePointerClick } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Tooltip } from "@/components/ui/tooltip";
import { EmailHtmlRenderer } from "@/components/messages/email-html-renderer";
import { cn } from "@/lib/utils";
import { ButtonBuilderDialog } from "./button-builder-dialog";

/**
 * The composer's HTML mode: the person writes or pastes their own email markup and sees it rendered
 * the way the reader will. Normal mail never comes through here; this is the separate, opt-in path.
 * The markup is sanitized for sending by the composer, exactly like the normal editor's output.
 */
export function HtmlSourceEditor({
	id,
	value,
	onChange,
	disabled,
	companyLayoutAvailable,
	brandLayout,
	onBrandLayoutChange,
	toolbarStart,
	toolbarEnd,
	footerContent,
	className,
}: {
	id: string;
	value: string;
	onChange: (html: string) => void;
	disabled?: boolean;
	/** The organisation has its own outbound layout (Admin → Branding → Email). */
	companyLayoutAvailable: boolean;
	brandLayout: boolean;
	onBrandLayoutChange: (next: boolean) => void;
	toolbarStart?: React.ReactNode;
	toolbarEnd?: React.ReactNode;
	footerContent?: React.ReactNode;
	className?: string;
}) {
	const { t } = useLanguage();
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	const [buttonOpen, setButtonOpen] = useState(false);
	/** Phones show one pane at a time; wider screens show code and preview side by side. */
	const [pane, setPane] = useState<"code" | "preview">("code");
	const selection = useRef<{ start: number; end: number } | null>(null);

	function openButton() {
		const element = textareaRef.current;
		selection.current = element ? { start: element.selectionStart, end: element.selectionEnd } : null;
		setButtonOpen(true);
	}

	function insertButton(buttonHtml: string) {
		const { start, end } = selection.current ?? { start: value.length, end: value.length };
		const before = value.slice(0, start);
		const after = value.slice(end);
		const snippet = `${before && !before.endsWith("\n") ? "\n" : ""}${buttonHtml}\n`;
		onChange(`${before}${snippet}${after}`);
		setPane("code");
		window.requestAnimationFrame(() => {
			const element = textareaRef.current;
			if (!element) return;
			const caret = before.length + snippet.length;
			element.focus();
			element.setSelectionRange(caret, caret);
		});
	}

	const paneButton = (target: "code" | "preview", label: string, Icon: typeof Code2) => (
		<button
			type="button"
			role="tab"
			aria-selected={pane === target}
			onClick={() => setPane(target)}
			className={cn("inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-neutral-500", pane === target && "bg-neutral-100 text-neutral-900")}
		>
			<Icon className="h-3.5 w-3.5" />
			{label}
		</button>
	);

	return (
		<div className={cn("flex min-h-0 flex-1 flex-col", className)}>
			<div role="tablist" className="flex shrink-0 items-center gap-1 px-3 pt-2 md:hidden">
				{paneButton("code", t("compose.html.code"), Code2)}
				{paneButton("preview", t("compose.html.preview"), Eye)}
			</div>
			<div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-2">
				<div className={cn("flex min-h-0 flex-col md:border-r md:border-neutral-100", pane !== "code" && "max-md:hidden")}>
					<p className="hidden px-4 pt-2 text-[11px] font-medium uppercase tracking-wide text-neutral-400 md:block">{t("compose.html.code")}</p>
					<textarea
						ref={textareaRef}
						id={id}
						value={value}
						onChange={(event) => onChange(event.target.value)}
						disabled={disabled}
						spellCheck={false}
						autoCapitalize="off"
						autoCorrect="off"
						placeholder={t("compose.html.placeholder")}
						aria-label={t("compose.html.code")}
						className="min-h-48 w-full flex-1 resize-none bg-transparent px-4 py-2 font-mono text-[12.5px] leading-5 text-neutral-900 outline-none placeholder:text-neutral-400"
					/>
				</div>
				<div className={cn("flex min-h-0 flex-col", pane !== "preview" && "max-md:hidden")}>
					<p className="hidden px-4 pt-2 text-[11px] font-medium uppercase tracking-wide text-neutral-400 md:block">{t("compose.html.preview")}</p>
					<div className="min-h-48 flex-1 overflow-auto px-4 py-2">
						{value.trim() ? (
							<EmailHtmlRenderer html={value} autoAllowRemote />
						) : (
							<p className="text-sm text-neutral-400">{t("compose.html.empty")}</p>
						)}
					</div>
				</div>
			</div>
			{companyLayoutAvailable && (
				<label className="flex shrink-0 items-center gap-2 border-t border-neutral-100 px-4 py-2 text-xs text-neutral-600" title={t("compose.html.companyLayoutHint")}>
					<input type="checkbox" checked={brandLayout} disabled={disabled} onChange={(event) => onBrandLayoutChange(event.target.checked)} className="h-4 w-4 accent-blue-600" />
					<span className="font-medium text-neutral-800">{t("compose.html.companyLayout")}</span>
					<span className="truncate text-neutral-500">{t("compose.html.companyLayoutHint")}</span>
				</label>
			)}
			{footerContent}
			<div className="relative flex items-center gap-0.5 max-md:gap-2 border-t border-neutral-100 px-4 py-3 max-md:border-t-0">
				{toolbarStart}
				<Tooltip label={t("editor.insertButton")}>
					<button
						type="button"
						aria-label={t("editor.insertButton")}
						disabled={disabled}
						onMouseDown={(event) => event.preventDefault()}
						onClick={openButton}
						className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900"
					>
						<MousePointerClick className="h-4 w-4" />
					</button>
				</Tooltip>
				{toolbarEnd}
				<ButtonBuilderDialog open={buttonOpen} onOpenChange={setButtonOpen} onInsert={insertButton} />
			</div>
		</div>
	);
}
