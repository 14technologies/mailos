import type { ContactTagStyle } from "@/lib/contacts/book-utils";
import { cn } from "@/lib/utils";

const CHIP_STYLE: Record<ContactTagStyle, string> = {
	accent: "border-teal-700 bg-teal-700 px-2.5 py-0.5 text-xs text-white",
	default: "border-neutral-300 bg-white px-2.5 py-0.5 text-xs text-neutral-800",
	muted: "border-transparent bg-neutral-100 px-2 py-px text-[11px] text-neutral-600",
};

export function ContactTagChip({ name, style, className }: { name: string; style: ContactTagStyle; className?: string }) {
	return <span className={cn("inline-flex max-w-48 shrink-0 items-center rounded-full border font-medium", CHIP_STYLE[style], className)}><span className="truncate">{name}</span></span>;
}
