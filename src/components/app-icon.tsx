import {
	CalendarDaysIcon, HardDriveIcon, MailIcon, MegaphoneIcon, SettingsIcon, ShieldCheckIcon, UsersIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import clsx from "clsx";
import { createElement } from "react";
import type { LucideIcon } from "./icons";

export type SolidIconName = "mail" | "calendar" | "contacts" | "campaigns" | "drive" | "admin" | "settings";

// The filled twin of an outline icon: the same drawing with its body filled. The strokes listed here
// (the envelope's flap, the calendar's lines) are drawn in the bar's own colour so they stay visible.
const SOLID: Record<SolidIconName, { icon: IconSvgElement; lines: number[]; holes?: number[] }> = {
	mail: { icon: MailIcon, lines: [0] },
	calendar: { icon: CalendarDaysIcon, lines: [0, 1, 2, 3, 4, 6] },
	contacts: { icon: UsersIcon, lines: [] },
	campaigns: { icon: MegaphoneIcon, lines: [] },
	drive: { icon: HardDriveIcon, lines: [1, 2] },
	admin: { icon: ShieldCheckIcon, lines: [1] },
	settings: { icon: SettingsIcon, lines: [], holes: [1] },
};

function Solid({ name, size }: { name: SolidIconName; size: number }) {
	const { icon, lines, holes = [] } = SOLID[name];
	// Bodies first, then the lines on top of them.
	const layers = icon.map((shape, index) => ({ shape, index })).sort((a, b) => Number(lines.includes(a.index) || holes.includes(a.index)) - Number(lines.includes(b.index) || holes.includes(b.index)));
	return (
		<svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
			{layers.map(({ shape: [tag, attributes], index }) => {
				const cut = lines.includes(index) || holes.includes(index);
				const { key: _key, ...rest } = attributes as Record<string, string>;
				return createElement(tag, {
					...rest,
					key: index,
					stroke: cut ? "var(--bar-surface)" : "currentColor",
					fill: holes.includes(index) ? "var(--bar-surface)" : cut ? "none" : "currentColor",
					strokeWidth: 1.75,
				});
			})}
		</svg>
	);
}

/** An app's icon in the rail and the phone's tab bar: an outline that fills in when the app is open. */
export function AppIcon({ icon: Outline, solid, active, size }: { icon: LucideIcon; solid?: SolidIconName; active?: boolean; size: number }) {
	return (
		<span className="mailos-app-icon" style={{ width: size, height: size }}>
			<span className={clsx("mailos-app-icon-layer", active && solid && "opacity-0")}><Outline size={size} /></span>
			{solid && <span className={clsx("mailos-app-icon-layer", !active && "opacity-0")}><Solid name={solid} size={size} /></span>}
		</span>
	);
}
