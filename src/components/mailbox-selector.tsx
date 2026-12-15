"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Check, ChevronDown, LogOut, Settings, ShieldCheck, UserPlus, UserRound, UsersRound } from "@/components/icons";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useDismissible } from "@/components/use-dismissible";
import { useLanguage } from "@/components/language-provider";
import { useSelectedMailbox } from "@/components/mailbox-provider";
import { ProgressiveAvatarImage } from "@/components/progressive-avatar-image";
import { isIdentityMailbox } from "@/components/mailbox-provider-utils";
import { useMessageCounts } from "@/hooks/use-message-counts";
import { clearCurrentUserCache, fetchCurrentUser } from "@/hooks/use-current-user";
import { getAvatarColorStyle } from "@/lib/avatar-colors";
import { logoutAllClientSessions, logoutClientSession } from "@/lib/auth/logout";
import { fetchBrowserAccounts, switchBrowserAccount, type BrowserAccount } from "@/lib/auth/accounts-client";
import {
	PROFILE_AVATAR_CHANGED_EVENT,
	getProfileAvatarUrl,
} from "@/lib/profile/avatar-client";
import { PROFILE_NAME_CHANGED_EVENT } from "@/lib/profile/name-client";
import type { ProfileAvatarChangedDetail, ProfileNameChangedDetail } from "@/lib/profile/types";
import { MAILBOX_AVATAR_CHANGED_EVENT } from "@/lib/mailboxes/avatar-client";
import type { MailboxAvatarChangedDetail } from "@/lib/mailboxes/avatar-client-types";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import type {
	AccountAvatarProps,
	MailboxAccountRowProps,
	MailboxSelectorUser,
	MailboxSelectorProps,
} from "./mailbox-selector-types";
import {
	getAccountInitial,
	getMailboxAddress,
	getMailboxName,
	isAdminPath,
} from "./mailbox-selector-utils";

// A server-rendered trigger has no click handler until hydration. Keep it a
// real link for that window so the first click is never lost.
const subscribeNothing = () => () => {};
const hydratedOnClient = () => true;
const hydratedOnServer = () => false;

function AccountAvatar({
	name,
	colorSeed = name,
	hasAvatar = false,
	avatarUrl = "/api/profile/avatar",
	size = "small",
	placeholder = false,
	onAvatarError,
}: AccountAvatarProps) {
	const { t } = useLanguage();
	const sizeClass = size === "large" ? "h-16 w-16 text-xl" : "h-10 w-10 text-sm";
	const iconClass = size === "large" ? "h-7 w-7" : "h-5 w-5";
	const [imageFailed, setImageFailed] = useState(false);

	useEffect(() => {
		setImageFailed(false);
	}, [avatarUrl, hasAvatar]);

	if (hasAvatar && !imageFailed) {
		return (
			<ProgressiveAvatarImage
				src={avatarUrl}
				alt={t("account.profilePicture", { name })}
				className={`${sizeClass} shrink-0 rounded-full border border-neutral-200 object-cover`}
				skipPreview={size === "small"}
				onError={() => {
					setImageFailed(true);
					onAvatarError?.();
				}}
			/>
		);
	}

	// The account name is not the mailbox identity; showing its initial first
	// makes the chip flip (D -> S). Until the mailbox loads, use a neutral icon.
	if (placeholder) {
		return (
			<div
				className={`${sizeClass} flex shrink-0 items-center justify-center rounded-full bg-neutral-200 text-neutral-500`}
				aria-hidden="true"
			>
				<UserRound className={iconClass} />
			</div>
		);
	}

	return (
		<div
			className={`${sizeClass} flex shrink-0 items-center justify-center rounded-full bg-blue-600 font-semibold text-white`}
			style={getAvatarColorStyle(colorSeed)}
			aria-hidden="true"
		>
			{getAccountInitial(name)}
		</div>
	);
}

function UnreadBadge({ count }: { count: number | null | undefined }) {
	const { t } = useLanguage();
	if (!count) return null;
	return (
		<span className="shrink-0 rounded-full bg-teal-100 px-2 py-0.5 text-[11px] font-semibold text-teal-800" aria-label={t("account.unreadCount", { count })}>
			{count > 99 ? "99+" : count}
		</span>
	);
}

/** Up to this many inboxes are listed straight away; more fold behind a toggle. */
const INBOXES_SHOWN = 4;

/** Sections that exist for every account, so a switch can stay where you are. */
const SHARED_SECTIONS = ["/calendar", "/drive", "/settings"];

function MailboxAccountRow({ mailbox, unread, avatarUrl, onSelect }: MailboxAccountRowProps) {
	const { t } = useLanguage();
	const name = getMailboxName(mailbox);

	return (
		<button
			type="button"
			onClick={onSelect}
			className="flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left transition-colors hover:bg-white"
		>
			<AccountAvatar
				name={name}
				colorSeed={getMailboxAddress(mailbox)}
				hasAvatar={!!mailbox.hasAvatar || !!avatarUrl}
				avatarUrl={avatarUrl ?? `/api/mailboxes/${mailbox.id}/avatar`}
			/>
			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-1.5">
					<p className="truncate text-sm font-semibold text-neutral-900">{name}</p>
					{mailbox.type === "shared" && (
						<Tooltip label={t("account.sharedInbox")}>
							<span title={t("account.sharedInbox")} aria-label={t("account.sharedInbox")} className="shrink-0 text-teal-700">
								<UsersRound className="h-3.5 w-3.5" />
							</span>
						</Tooltip>
					)}
				</div>
				<p className="truncate text-xs text-neutral-500">{getMailboxAddress(mailbox)}</p>
			</div>
			{unread > 0 && (
				<UnreadBadge count={unread} />
			)}
		</button>
	);
}

export function MailboxSelector({ initialUser }: MailboxSelectorProps = {}) {
	const { t } = useLanguage();
	const { selectedMailbox, setSelectedMailbox, mailboxes, isLoading } = useSelectedMailbox();
	const pathname = usePathname();
	const router = useRouter();
	const [open, setOpen] = useState(false);
	const [user, setUser] = useState<MailboxSelectorUser | null>(initialUser ?? null);
	const [hasAvatar, setHasAvatar] = useState(!!initialUser?.hasAvatar);
	const [avatarUrl, setAvatarUrl] = useState("/api/profile/avatar");
	const [mailboxAvatarUrls, setMailboxAvatarUrls] = useState<Record<string, string>>({});
	const [inboxesOpen, setInboxesOpen] = useState(false);
	const [browserAccounts, setBrowserAccounts] = useState<BrowserAccount[]>([]);
	const hydrated = useSyncExternalStore(subscribeNothing, hydratedOnClient, hydratedOnServer);

	useEffect(() => {
		if (!open) return;
		let active = true;
		void fetchBrowserAccounts().then((accounts) => {
			if (active) setBrowserAccounts(accounts);
		});
		return () => {
			active = false;
		};
	}, [open]);
	const otherAccounts = browserAccounts.filter((account) => !account.active && account.userId !== user?.id);
	const ref = useRef<HTMLDivElement>(null);
	const { counts } = useMessageCounts(null, open);

	useDismissible(open, () => setOpen(false), ref);

	useEffect(() => {
		// The landing page passes the account the server already resolved; fetching
		// it again here would duplicate the same /api/auth/me request.
		if (initialUser) return;
		let active = true;
		void fetchCurrentUser()
			.then((user) => {
				if (!active) return;
				setUser(user);
				setHasAvatar(!!user?.hasAvatar);
			})
			.catch(() => { if (active) setUser(null); });
		return () => { active = false; };
	}, [initialUser]);

	useEffect(() => {
		function onAvatarChanged(event: Event) {
			clearCurrentUserCache();
			const detail = (event as CustomEvent<ProfileAvatarChangedDetail>).detail;
			setAvatarUrl(detail?.url ?? getProfileAvatarUrl());
			setHasAvatar(true);
			setMailboxAvatarUrls((current) => {
				const next = { ...current };
				const version = Date.now();
				for (const mailbox of mailboxes) {
					if (isIdentityMailbox(mailbox)) {
						next[mailbox.id] = `/api/mailboxes/${mailbox.id}/avatar?v=${version}`;
					}
				}
				return next;
			});
		}

		window.addEventListener(PROFILE_AVATAR_CHANGED_EVENT, onAvatarChanged);
		return () => window.removeEventListener(PROFILE_AVATAR_CHANGED_EVENT, onAvatarChanged);
	}, [mailboxes]);

	useEffect(() => {
		function onNameChanged(event: Event) {
			clearCurrentUserCache();
			const { name } = (event as CustomEvent<ProfileNameChangedDetail>).detail;
			setUser((current) => current ? { ...current, name } : current);
		}

		window.addEventListener(PROFILE_NAME_CHANGED_EVENT, onNameChanged);
		return () => window.removeEventListener(PROFILE_NAME_CHANGED_EVENT, onNameChanged);
	}, []);

	useEffect(() => {
		function onMailboxAvatarChanged(event: Event) {
			const detail = (event as CustomEvent<MailboxAvatarChangedDetail>).detail;
			if (!detail?.mailboxId || !detail.url) return;
			setMailboxAvatarUrls((current) => ({
				...current,
				[detail.mailboxId]: detail.url,
			}));
		}

		window.addEventListener(MAILBOX_AVATAR_CHANGED_EVENT, onMailboxAvatarChanged);
		return () => window.removeEventListener(MAILBOX_AVATAR_CHANGED_EVENT, onMailboxAvatarChanged);
	}, []);

	if (isLoading && !initialUser) {
		return <Skeleton className="h-10 w-10 rounded-full" />;
	}

	const selectedName = selectedMailbox ? getMailboxName(selectedMailbox) : user?.name ?? t("account.fallbackName");
	const selectedEmail = selectedMailbox ? getMailboxAddress(selectedMailbox) : user?.email ?? "";
	const selectedMailboxAvatarUrl = selectedMailbox
		? mailboxAvatarUrls[selectedMailbox.id]
		: undefined;
	const selectedHasAvatar = selectedMailbox
		? !!selectedMailbox.hasAvatar || !!selectedMailboxAvatarUrl
		: hasAvatar;
	const selectedAvatarUrl = selectedMailbox
		? selectedMailboxAvatarUrl ?? `/api/mailboxes/${selectedMailbox.id}/avatar`
		: avatarUrl;
	const identityPending = isLoading && !selectedMailbox;
	const otherMailboxes = mailboxes.filter((mailbox) => mailbox.id !== selectedMailbox?.id);
	const adminActive = isAdminPath(pathname);

	async function logout() {
		const switched = await logoutClientSession();
		setOpen(false);
		router.replace(switched ? "/inbox" : "/login");
		router.refresh();
	}

	async function switchAccount(userId: string) {
		const error = await switchBrowserAccount(userId);
		setOpen(false);
		if (error) {
			router.push("/login?add=1");
			return;
		}
		const section = SHARED_SECTIONS.find((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
		router.replace(section === "/settings" ? pathname : section ?? "/inbox");
		router.refresh();
	}

	async function logoutAll() {
		await logoutAllClientSessions();
		setOpen(false);
		router.replace("/login");
		router.refresh();
	}

	const triggerAvatar = (
		<AccountAvatar
			name={selectedName}
			colorSeed={selectedEmail || selectedName}
			hasAvatar={selectedHasAvatar}
			avatarUrl={selectedAvatarUrl}
			placeholder={identityPending}
			onAvatarError={() => {
				if (!selectedMailbox) setHasAvatar(false);
			}}
		/>
	);

	return (
		<div ref={ref} className="relative">
			{hydrated ? (
				<button
					type="button"
					onClick={() => setOpen((value) => !value)}
					className="rounded-full p-1 transition-colors hover:bg-neutral-200"
					aria-label={t("account.openMenu")}
					aria-expanded={open}
				>
					{triggerAvatar}
				</button>
			) : (
				<Link
					href="/inbox"
					className="inline-flex rounded-full p-1 transition-colors hover:bg-neutral-200"
					aria-label={t("navigation.inbox")}
				>
					{triggerAvatar}
				</Link>
			)}

			{open && (
				<>
					{/* Phones: the menu is a bottom sheet over a dimmed page. */}
					<div className="fixed inset-0 z-[89] bg-neutral-950/30 md:hidden" aria-hidden="true" onClick={() => setOpen(false)} />
					<div
						role="dialog"
						aria-label={t("account.openMenu")}
						className="z-90 overflow-y-auto border border-neutral-200 bg-[#eef3fb] p-3 shadow-2xl shadow-neutral-900/20 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[85dvh] max-md:rounded-t-[28px] max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))] md:absolute md:right-0 md:top-14 md:max-h-[82vh] md:w-[360px] md:rounded-[28px]"
					>
						<div className="mx-auto mb-2 h-1 w-10 rounded-full bg-neutral-300 md:hidden" aria-hidden="true" />
						<div className="rounded-[22px] bg-white px-5 py-5">
							<div className="flex items-center gap-4">
								<AccountAvatar
									name={selectedName}
									colorSeed={selectedEmail || selectedName}
									hasAvatar={selectedHasAvatar}
									avatarUrl={selectedAvatarUrl}
									size="large"
									placeholder={identityPending}
									onAvatarError={() => {
										if (!selectedMailbox) setHasAvatar(false);
									}}
								/>
								<div className="min-w-0 flex-1">
									<div className="flex items-center gap-2">
										<p className="truncate text-lg font-semibold text-neutral-900">{selectedName}</p>
										{selectedMailbox?.type === "shared" && (
											<Tooltip label={t("account.sharedInbox")}>
												<span title={t("account.sharedInbox")} aria-label={t("account.sharedInbox")} className="shrink-0 text-teal-700">
													<UsersRound className="h-4 w-4" />
												</span>
											</Tooltip>
										)}
									</div>
									<p className="truncate text-sm text-neutral-500">{selectedEmail}</p>
								</div>
								<Check className="h-5 w-5 shrink-0 text-teal-700" />
							</div>
							<Link
								href="/settings/account"
								onClick={() => setOpen(false)}
								className="mt-4 flex items-center justify-center gap-2 rounded-full border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-800 hover:bg-[#f2f6fc]"
							>
								<Settings size={16} className="text-neutral-600" />
								{t("account.manage")}
							</Link>
						</div>

						{otherMailboxes.length > 0 && (
							<div className="mt-2 rounded-[22px] bg-white/55 p-1">
								<p className="px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-neutral-500">
									{t("account.switchInbox")}
								</p>
								{(inboxesOpen ? otherMailboxes : otherMailboxes.slice(0, INBOXES_SHOWN)).map((mailbox) => {
									const mailboxCount = counts.mailboxes.find((count) => count.mailboxId === mailbox.id);
									return (
										<MailboxAccountRow
											key={mailbox.id}
											mailbox={mailbox}
											unread={mailboxCount?.unread ?? 0}
											avatarUrl={mailboxAvatarUrls[mailbox.id]}
											onSelect={() => {
												setSelectedMailbox(mailbox);
												setOpen(false);
												router.push("/inbox");
											}}
										/>
									);
								})}
								{otherMailboxes.length > INBOXES_SHOWN && (
									<button
										type="button"
										onClick={() => setInboxesOpen((value) => !value)}
										aria-expanded={inboxesOpen}
										className="flex w-full items-center justify-between rounded-2xl px-4 py-2.5 text-sm font-medium text-neutral-700 hover:bg-white"
									>
										{inboxesOpen ? t("account.showFewer") : t("account.inboxes", { count: otherMailboxes.length })}
										<ChevronDown size={16} className={`transition-transform ${inboxesOpen ? "rotate-180" : ""}`} />
									</button>
								)}
							</div>
						)}

						<div className="mt-2 rounded-[22px] bg-white/55 p-1">
							{otherAccounts.length > 0 && (
								<p className="px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-neutral-500">
									{t("account.otherAccounts")}
								</p>
							)}
							{otherAccounts.map((account) => (
								<button
									key={account.userId}
									type="button"
									onClick={() => void switchAccount(account.userId)}
									className="flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left transition-colors hover:bg-white"
								>
									<AccountAvatar
										name={account.name}
										colorSeed={account.email}
										hasAvatar={account.hasAvatar}
										avatarUrl={`/api/auth/accounts/${account.userId}/avatar`}
									/>
									<div className="min-w-0 flex-1">
										<p className="truncate text-sm font-semibold text-neutral-900">{account.name}</p>
										<p className="truncate text-xs text-neutral-500">{account.email}</p>
									</div>
									<UnreadBadge count={account.unread} />
								</button>
							))}
							<Link
								href="/login?add=1"
								onClick={() => setOpen(false)}
								className="flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-medium text-neutral-800 transition-colors hover:bg-white"
							>
								<span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-dashed border-neutral-400 text-neutral-600">
									<UserPlus size={18} />
								</span>
								{t("account.addAnother")}
							</Link>
						</div>

						<div className="mt-2 overflow-hidden rounded-[22px] bg-white">
							{user?.role === "admin" && (
								<Link
									href="/admin"
									onClick={() => setOpen(false)}
									className={`flex items-center gap-3 px-5 py-4 text-sm font-medium text-neutral-800 hover:bg-[#f2f6fc] ${adminActive ? "bg-teal-50" : ""}`}
								>
									<ShieldCheck size={18} className="text-neutral-600" />
									{t("account.admin")}
									{adminActive && <Check className="ml-auto h-4 w-4 text-teal-700" />}
								</Link>
							)}
							<button
								type="button"
								onClick={logout}
								className="flex w-full items-center gap-3 border-t border-neutral-100 px-5 py-4 text-left text-sm font-medium text-neutral-800 first:border-t-0 hover:bg-[#f2f6fc]"
							>
								<LogOut size={18} className="text-neutral-600" />
								{t("account.signOut")}
							</button>
							{otherAccounts.length > 0 && (
								<button
									type="button"
									onClick={logoutAll}
									className="flex w-full items-center gap-3 border-t border-neutral-100 px-5 py-4 text-left text-sm font-medium text-neutral-800 hover:bg-[#f2f6fc]"
								>
									<LogOut size={18} className="text-neutral-600" />
									{t("account.signOutAll")}
								</button>
							)}
						</div>
					</div>
				</>
			)}
		</div>
	);
}
