"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLanguage } from "@/components/language-provider";
import type { TranslationKey } from "@/lib/i18n/types";
import { cn } from "@/lib/utils";
import {
	DEFAULT_EMAIL_BUTTON,
	EMAIL_BUTTON_ALIGNS,
	EMAIL_BUTTON_COLORS,
	EMAIL_BUTTON_KINDS,
	EMAIL_BUTTON_LABEL_MAX,
	EMAIL_BUTTON_SHAPES,
	EMAIL_BUTTON_SIZES,
	EMAIL_BUTTON_VARIANTS,
	buildEmailButtonHref,
	defaultEmailButtonLabel,
	normalizeEmailButton,
	renderEmailButtonHtml,
	type EmailButtonOptions,
} from "@/lib/email/email-button";

/** The look of the last button is remembered on this device; the link and label are not. */
const STYLE_STORAGE_KEY = "mailos.emailButton.style";
type StyleFields = Pick<EmailButtonOptions, "variant" | "color" | "textColor" | "size" | "shape" | "align" | "fullWidth" | "bold">;

function loadStyle(): EmailButtonOptions {
	try {
		const saved = JSON.parse(window.localStorage.getItem(STYLE_STORAGE_KEY) ?? "null") as Partial<StyleFields> | null;
		return normalizeEmailButton({ ...DEFAULT_EMAIL_BUTTON, ...saved, kind: "link", target: "", extra: "", label: "" });
	} catch {
		return { ...DEFAULT_EMAIL_BUTTON };
	}
}

function saveStyle(options: EmailButtonOptions) {
	const { variant, color, textColor, size, shape, align, fullWidth, bold } = options;
	try {
		window.localStorage.setItem(STYLE_STORAGE_KEY, JSON.stringify({ variant, color, textColor, size, shape, align, fullWidth, bold } satisfies StyleFields));
	} catch {
		// Private browsing: the style simply isn't remembered.
	}
}

function Segmented<T extends string>({ value, options, onChange, label, labelFor }: {
	value: T;
	options: T[];
	onChange: (next: T) => void;
	label: string;
	labelFor: (option: T) => string;
}) {
	return (
		<div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1 rounded-lg bg-neutral-100 p-1">
			{options.map((option) => (
				<button
					key={option}
					type="button"
					role="radio"
					aria-checked={value === option}
					onClick={() => onChange(option)}
					className={cn(
						"flex-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-neutral-600 hover:text-neutral-900",
						value === option && "bg-white text-neutral-900 shadow-sm",
					)}
				>
					{labelFor(option)}
				</button>
			))}
		</div>
	);
}

function Field({ label, children, htmlFor }: { label: string; children: React.ReactNode; htmlFor?: string }) {
	return (
		<div className="space-y-1.5">
			<label htmlFor={htmlFor} className="block text-xs font-medium text-neutral-600">{label}</label>
			{children}
		</div>
	);
}

const inputClass = "h-9 w-full rounded-md border border-neutral-200 bg-white px-2.5 text-sm text-neutral-900 outline-none focus:border-blue-500";

/**
 * Builds an email-safe call-to-action button: what it opens (web link, email, phone call, WhatsApp),
 * its label, and its look (style, colours, size, corners, alignment). Hands back an HTML fragment.
 */
export function ButtonBuilderDialog({ open, onOpenChange, onInsert }: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onInsert: (html: string) => void;
}) {
	const { t } = useLanguage();
	const [options, setOptions] = useState<EmailButtonOptions>(DEFAULT_EMAIL_BUTTON);
	const [touched, setTouched] = useState(false);
	// Handed over once the dialog has closed: closing moves focus back to the editor, which would
	// otherwise land the caret at the top of the message instead of after the new button.
	const pending = useRef<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setOptions(loadStyle());
		setTouched(false);
	}, [open]);

	const set = <K extends keyof EmailButtonOptions>(key: K, value: EmailButtonOptions[K]) => setOptions((current) => ({ ...current, [key]: value }));
	const href = buildEmailButtonHref(options.kind, options.target, options.extra);
	const previewHtml = useMemo(
		() => renderEmailButtonHtml({ ...options, target: href ? options.target : options.kind === "email" ? "name@example.com" : options.kind === "link" ? "example.com" : "+923001234567" }),
		[href, options],
	);

	const kindLabel: Record<EmailButtonOptions["kind"], TranslationKey> = { link: "button.kind.link", email: "button.kind.email", phone: "button.kind.phone", whatsapp: "button.kind.whatsapp" };
	const targetLabel: Record<EmailButtonOptions["kind"], TranslationKey> = { link: "button.target.link", email: "button.target.email", phone: "button.target.phone", whatsapp: "button.target.whatsapp" };
	const targetPlaceholder: Record<EmailButtonOptions["kind"], string> = { link: "https://example.com", email: "name@example.com", phone: "+92 300 1234567", whatsapp: "+92 300 1234567" };
	const variantLabel: Record<EmailButtonOptions["variant"], TranslationKey> = { filled: "button.variant.filled", outline: "button.variant.outline", soft: "button.variant.soft", text: "button.variant.text" };
	const sizeLabel: Record<EmailButtonOptions["size"], TranslationKey> = { sm: "button.size.sm", md: "button.size.md", lg: "button.size.lg" };
	const shapeLabel: Record<EmailButtonOptions["shape"], TranslationKey> = { square: "button.shape.square", rounded: "button.shape.rounded", pill: "button.shape.pill" };
	const alignLabel: Record<EmailButtonOptions["align"], TranslationKey> = { left: "button.align.left", center: "button.align.center", right: "button.align.right" };

	function insert() {
		setTouched(true);
		const html = renderEmailButtonHtml(options);
		if (!html) return;
		saveStyle(options);
		pending.current = html;
		onOpenChange(false);
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				className="w-[min(640px,calc(100vw-24px))] p-5 sm:p-6"
				onCloseAutoFocus={(event) => {
					const html = pending.current;
					if (!html) return;
					pending.current = null;
					event.preventDefault();
					onInsert(html);
				}}
			>
				<DialogHeader className="mb-4">
					<DialogTitle>{t("button.title")}</DialogTitle>
					<DialogDescription>{t("button.description")}</DialogDescription>
				</DialogHeader>
				<form
					className="space-y-4"
					onSubmit={(event) => {
						event.preventDefault();
						event.stopPropagation();
						insert();
					}}
				>
					<Field label={t("button.kind")}>
						<Segmented value={options.kind} options={EMAIL_BUTTON_KINDS} onChange={(kind) => { setOptions((current) => ({ ...current, kind, target: "", extra: "" })); setTouched(false); }} label={t("button.kind")} labelFor={(kind) => t(kindLabel[kind])} />
					</Field>
					<div className="grid gap-3 sm:grid-cols-2">
						<Field label={t(targetLabel[options.kind])} htmlFor="email-button-target">
							<input
								id="email-button-target"
								autoFocus
								value={options.target}
								onChange={(event) => set("target", event.target.value)}
								onBlur={() => { if (options.target.trim()) setTouched(true); }}
								placeholder={targetPlaceholder[options.kind]}
								inputMode={options.kind === "phone" || options.kind === "whatsapp" ? "tel" : options.kind === "email" ? "email" : "url"}
								aria-invalid={touched && !href}
								className={cn(inputClass, touched && !href && "border-red-400")}
							/>
							{touched && !href && <p className="text-xs text-red-600">{t(options.kind === "link" ? "button.error.link" : options.kind === "email" ? "button.error.email" : "button.error.phone")}</p>}
						</Field>
						<Field label={t("button.label")} htmlFor="email-button-label">
							<input id="email-button-label" value={options.label} maxLength={EMAIL_BUTTON_LABEL_MAX} onChange={(event) => set("label", event.target.value)} placeholder={defaultEmailButtonLabel(options.kind)} className={inputClass} />
						</Field>
						{(options.kind === "email" || options.kind === "whatsapp") && (
							<div className="sm:col-span-2">
								<Field label={t(options.kind === "email" ? "button.extra.subject" : "button.extra.message")} htmlFor="email-button-extra">
									<input id="email-button-extra" value={options.extra} maxLength={500} onChange={(event) => set("extra", event.target.value)} className={inputClass} />
								</Field>
							</div>
						)}
					</div>

					<Field label={t("button.style")}>
						<Segmented value={options.variant} options={EMAIL_BUTTON_VARIANTS} onChange={(variant) => set("variant", variant)} label={t("button.style")} labelFor={(variant) => t(variantLabel[variant])} />
					</Field>

					<div className="grid gap-3 sm:grid-cols-2">
						<Field label={t("button.color")}>
							<div className="flex flex-wrap items-center gap-1.5">
								{EMAIL_BUTTON_COLORS.map((color) => (
									<button
										key={color}
										type="button"
										aria-label={color}
										aria-pressed={options.color === color}
										onClick={() => set("color", color)}
										className={cn("h-7 w-7 rounded-full border border-black/10", options.color === color && "ring-2 ring-blue-500 ring-offset-2")}
										style={{ backgroundColor: color }}
									/>
								))}
								<label className="relative h-7 w-7 cursor-pointer overflow-hidden rounded-full border border-neutral-300 bg-[conic-gradient(red,yellow,lime,aqua,blue,magenta,red)]" title={t("button.customColor")}>
									<span className="sr-only">{t("button.customColor")}</span>
									<input type="color" value={options.color} onChange={(event) => set("color", event.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
								</label>
							</div>
						</Field>
						<Field label={t("button.textColor")}>
							<div className="flex items-center gap-2">
								<Segmented
									value={options.textColor ? "custom" : "auto"}
									options={["auto", "custom"]}
									onChange={(choice) => set("textColor", choice === "auto" ? null : options.textColor ?? "#ffffff")}
									label={t("button.textColor")}
									labelFor={(choice) => t(choice === "auto" ? "button.textColor.auto" : "button.textColor.custom")}
								/>
								{options.textColor && (
									<input type="color" aria-label={t("button.textColor")} value={options.textColor} onChange={(event) => set("textColor", event.target.value)} className="h-8 w-10 cursor-pointer rounded border border-neutral-200 bg-white" />
								)}
							</div>
						</Field>
					</div>

					<div className="grid gap-3 sm:grid-cols-3">
						<Field label={t("button.size")}>
							<Segmented value={options.size} options={EMAIL_BUTTON_SIZES} onChange={(size) => set("size", size)} label={t("button.size")} labelFor={(size) => t(sizeLabel[size])} />
						</Field>
						<Field label={t("button.shape")}>
							<Segmented value={options.shape} options={EMAIL_BUTTON_SHAPES} onChange={(shape) => set("shape", shape)} label={t("button.shape")} labelFor={(shape) => t(shapeLabel[shape])} />
						</Field>
						<Field label={t("button.align")}>
							<Segmented value={options.align} options={EMAIL_BUTTON_ALIGNS} onChange={(align) => set("align", align)} label={t("button.align")} labelFor={(align) => t(alignLabel[align])} />
						</Field>
					</div>
					<div className="flex flex-wrap gap-4 text-sm text-neutral-700">
						<label className="inline-flex items-center gap-2">
							<input type="checkbox" checked={options.fullWidth} disabled={options.variant === "text"} onChange={(event) => set("fullWidth", event.target.checked)} className="h-4 w-4 accent-blue-600" />
							{t("button.fullWidth")}
						</label>
						<label className="inline-flex items-center gap-2">
							<input type="checkbox" checked={options.bold} onChange={(event) => set("bold", event.target.checked)} className="h-4 w-4 accent-blue-600" />
							{t("button.bold")}
						</label>
					</div>

					<div>
						<p className="mb-1.5 text-xs font-medium text-neutral-600">{t("button.preview")}</p>
						{/* Built and escaped by renderEmailButtonHtml; light paper, as recipients usually see it. */}
						<div className="rounded-lg border border-neutral-200 bg-white px-4 py-2 [color-scheme:light]" dangerouslySetInnerHTML={{ __html: previewHtml ?? "" }} />
					</div>

					<div className="flex justify-end gap-2 pt-1">
						<button type="button" onClick={() => onOpenChange(false)} className="rounded-md px-3 py-2 text-sm font-medium text-neutral-600 hover:bg-neutral-100">
							{t("button.cancel")}
						</button>
						<button type="submit" className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50" disabled={touched && !href}>
							{t("button.insert")}
						</button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}
