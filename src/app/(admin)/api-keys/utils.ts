import type { TranslationKey } from "@/lib/i18n/types";
import type { AdminApiKeyScope } from "@/lib/api/scopes-types";

export const ADMIN_KEY_PERMISSIONS: { value: AdminApiKeyScope; labelKey: TranslationKey; descriptionKey: TranslationKey }[] = [
	{ value: "domains", labelKey: "adminKeys.perm.domains", descriptionKey: "adminKeys.perm.domainsDesc" },
	{ value: "accounts", labelKey: "adminKeys.perm.accounts", descriptionKey: "adminKeys.perm.accountsDesc" },
	{ value: "mailboxes", labelKey: "adminKeys.perm.mailboxes", descriptionKey: "adminKeys.perm.mailboxesDesc" },
	{ value: "storage", labelKey: "adminKeys.perm.storage", descriptionKey: "adminKeys.perm.storageDesc" },
	{ value: "contacts:write", labelKey: "adminKeys.perm.contacts", descriptionKey: "adminKeys.perm.contactsDesc" },
];

/** An MCP key manages MailOS; saving website contacts goes through the API, so it needs a standard key. */
export function worksWithMcp(scope: AdminApiKeyScope): boolean {
	return scope !== "contacts:write";
}

export function parseApiKeyScopes(scopes: string): string[] {
	try {
		const parsed = JSON.parse(scopes);
		return Array.isArray(parsed) ? parsed.filter((scope) => typeof scope === "string") : [];
	} catch {
		return [];
	}
}
