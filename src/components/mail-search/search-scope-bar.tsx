"use client";

import { useLanguage } from "@/components/language-provider";
import { parseSearchQuery, setSearchAllFolders } from "@/lib/search/query-utils";
import { useMailSearch } from "@/components/mail-search/mail-search-context";

/** Shown above search results: says where the search looks and switches between the open folder and all mail. */
export function SearchScopeBar() {
	const { t } = useLanguage();
	const { input, query, setQuery } = useMailSearch();
	if (!query.trim()) return null;
	const all = !!parseSearchQuery(input).allFolders;
	return (
		<div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 border-b border-neutral-200 px-4 text-sm text-neutral-600 md:px-6">
			<span role="status">{t(all ? "search.scopeAll" : "search.scopeFolder")}</span>
			<button type="button" onClick={() => setQuery(setSearchAllFolders(input, !all))} className="min-h-11 font-medium text-blue-600 hover:underline">
				{t(all ? "search.onlyThisFolder" : "search.allMail")}
			</button>
		</div>
	);
}
