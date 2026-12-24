"use client";

import { useState } from "react";
import { KeyRound } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { TranslationKey } from "@/lib/i18n/types";
import type { McpOAuthScope } from "@/lib/mcp/oauth";
import type { AuthorizeParams } from "./params";

const PERMISSIONS: { scope: McpOAuthScope; label: TranslationKey; description: TranslationKey }[] = [
	{ scope: "mcp:read", label: "apiKeys.mcpRead.label", description: "apiKeys.mcpRead.description" },
	{ scope: "mcp:draft", label: "apiKeys.mcpDraft.label", description: "apiKeys.mcpDraft.description" },
	{ scope: "mcp:organize", label: "apiKeys.mcpOrganize.label", description: "apiKeys.mcpOrganize.description" },
	{ scope: "mcp:request-send", label: "apiKeys.mcpRequestSend.label", description: "apiKeys.mcpRequestSend.description" },
	{ scope: "mcp:calendar-read", label: "apiKeys.mcpCalendarRead.label", description: "apiKeys.mcpCalendarRead.description" },
	{ scope: "mcp:calendar-write", label: "apiKeys.mcpCalendarWrite.label", description: "apiKeys.mcpCalendarWrite.description" },
	{ scope: "mcp:send", label: "apiKeys.mcpSend.label", description: "apiKeys.mcpSend.description" },
	{ scope: "mcp:campaigns", label: "apiKeys.mcpCampaigns.label", description: "apiKeys.mcpCampaigns.description" },
];
/** Full control: the AI sends without asking. Ticked from the start like the rest; the screen says so and warns while either is ticked. */
const FULL_CONTROL: McpOAuthScope[] = ["mcp:send", "mcp:campaigns"];

type Props =
	| { error: string; client?: never; params?: never; account?: never; mailboxes?: never; requestedScopes?: never }
	| { error?: never; client: { name: string; returnHost: string }; params: AuthorizeParams; account: string; mailboxes: { id: string; address: string }[]; requestedScopes: McpOAuthScope[] };

export function OAuthConsentClient(props: Props) {
	const { t } = useLanguage();
	const [scopes, setScopes] = useState<McpOAuthScope[]>(() => [...new Set([...(props.requestedScopes?.length ? props.requestedScopes : PERMISSIONS.map((item) => item.scope)), ...FULL_CONTROL])]);
	const [everythingTicked] = useState(() => scopes.length === PERMISSIONS.length);
	const [mailboxIds, setMailboxIds] = useState<string[]>(() => props.mailboxes?.map((mailbox) => mailbox.id) ?? []);
	const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
	const [error, setError] = useState<string | null>(null);

	if (props.error !== undefined) {
		return <AuthShell icon={KeyRound} title={t("oauth.problemTitle")} description={props.error}><p className="text-sm text-neutral-500">{t("oauth.problemHint")}</p></AuthShell>;
	}
	const { client, params, account, mailboxes } = props;
	const needsMailbox = scopes.some((scope) => !scope.startsWith("mcp:calendar-"));

	async function answer(decision: "allow" | "deny") {
		setBusy(decision);
		setError(null);
		try {
			const response = await fetch("/api/oauth/authorize", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				credentials: "same-origin",
				body: JSON.stringify({
					decision,
					params: { client_id: params.clientId, redirect_uri: params.redirectUri, code_challenge: params.codeChallenge, ...(params.state ? { state: params.state } : {}), ...(params.scope ? { scope: params.scope } : {}) },
					scopes,
					mailboxIds: needsMailbox ? mailboxIds : [],
				}),
			});
			const data = await response.json().catch(() => ({})) as { redirect?: string; error?: string };
			if (!response.ok || !data.redirect) throw new Error(data.error ?? t("oauth.failed"));
			window.location.assign(data.redirect);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("oauth.failed"));
			setBusy(null);
		}
	}

	return (
		<AuthShell icon={KeyRound} title={t("oauth.heading", { app: client.name })} description={t("oauth.description", { account })}>
			<div className="space-y-5">
				<fieldset className="space-y-1">
					<legend className="mb-2 text-sm font-medium">{t("oauth.permissions")}</legend>
					<p className="pb-1 text-sm text-neutral-700">{t(everythingTicked ? "oauth.allTicked" : "oauth.requestedTicked")}</p>
					{PERMISSIONS.map((item) => (
						<label key={item.scope} className="flex items-start gap-3 py-1.5 text-sm">
							<Checkbox checked={scopes.includes(item.scope)} onChange={(event) => setScopes((current) => event.target.checked ? [...current, item.scope] : current.filter((scope) => scope !== item.scope))} />
							<span><strong>{t(item.label)}</strong><span className="block text-neutral-500">{t(item.description)}</span></span>
						</label>
					))}
				</fieldset>
				{scopes.some((scope) => FULL_CONTROL.includes(scope)) && <p role="note" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">{t("oauth.fullControlWarning")}</p>}
				{needsMailbox && (
					<fieldset className="space-y-1">
						<legend className="mb-2 text-sm font-medium">{t("oauth.mailboxes")}</legend>
						{mailboxes.length === 0 && <p className="text-sm text-neutral-500">{t("apiKeys.noMailboxes")}</p>}
						{mailboxes.map((mailbox) => (
							<label key={mailbox.id} className="flex items-center gap-3 py-1 text-sm max-md:min-h-11">
								<Checkbox checked={mailboxIds.includes(mailbox.id)} onChange={(event) => setMailboxIds((current) => event.target.checked ? [...current, mailbox.id] : current.filter((id) => id !== mailbox.id))} />
								{mailbox.address}
							</label>
						))}
					</fieldset>
				)}
				<p className="rounded-2xl bg-neutral-100 px-4 py-3 text-xs text-neutral-600">{t(scopes.some((scope) => FULL_CONTROL.includes(scope)) ? "oauth.safetyFull" : "oauth.safety", { host: client.returnHost })}</p>
				{error && <p role="alert" className="rounded-2xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{error}</p>}
				<div className="flex flex-col gap-2 sm:flex-row-reverse">
					<Button type="button" className="h-11 flex-1 rounded-full" disabled={!!busy || !scopes.length || (needsMailbox && !mailboxIds.length)} onClick={() => void answer("allow")}>{busy === "allow" ? t("oauth.allowing") : t("oauth.allow")}</Button>
					<Button type="button" variant="outline" className="h-11 flex-1 rounded-full" disabled={!!busy} onClick={() => void answer("deny")}>{t("oauth.deny")}</Button>
				</div>
				<p className="text-center text-xs text-neutral-500"><a href="/privacy" target="_blank" rel="noreferrer" className="underline">{t("legal.privacy")}</a> · <a href="/terms" target="_blank" rel="noreferrer" className="underline">{t("legal.terms")}</a></p>
			</div>
		</AuthShell>
	);
}
