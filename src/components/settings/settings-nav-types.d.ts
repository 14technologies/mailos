import type { LucideIcon } from "@/components/icons";
import type { TranslationKey } from "@/lib/i18n/types";

export type SettingsNavItem = {
	href: string;
	labelKey: TranslationKey;
	icon: LucideIcon;
	requiresMailboxAccess?: boolean;
};

export type SettingsNavSection = {
	labelKey: TranslationKey;
	items: SettingsNavItem[];
};
