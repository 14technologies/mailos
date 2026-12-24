"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ChevronRight } from "@/components/icons";
import { cn } from "@/lib/utils";
import { readStorage, writeStorage } from "./reorderable-list-utils";

/** Open/closed state of a menu section, remembered in localStorage. Starts open. */
export function useSectionOpen(storageKey: string): [boolean, () => void] {
	const [open, setOpen] = useState(true);
	useEffect(() => { setOpen(readStorage(storageKey, true)); }, [storageKey]);
	function toggle() {
		writeStorage(storageKey, !open);
		setOpen(!open);
	}
	return [open, toggle];
}

/** Collapsible section label: small text behind a chevron that turns when the section opens. */
export function NavSectionHeader({ label, open, onToggle, children }: { label: string; open: boolean; onToggle: () => void; children?: ReactNode }) {
	return (
		<div className="mt-4 flex h-9 shrink-0 items-center justify-between gap-1 pe-1">
			<button type="button" onClick={onToggle} aria-expanded={open} className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg ps-3 pe-3 text-start text-[13px] font-medium text-neutral-500 hover:text-neutral-800 max-md:text-sm">
				<ChevronRight className={cn("h-3.5 w-3.5 shrink-0 transition-transform rtl:-scale-x-100", open && "rotate-90")} />
				<span className="truncate">{label}</span>
			</button>
			{children}
		</div>
	);
}
