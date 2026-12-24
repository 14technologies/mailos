"use client";

import { SkipToContent } from "@/components/skip-to-content";
import { BackButton } from "@/components/back-button";
import { AppRail } from "@/components/app-rail";
import { useLanguage } from "@/components/language-provider";
import { ScreenMain } from "@/components/screen-main";
import { Suspense } from "react";
import { AuthGuard } from "@/components/auth/auth-guard";
import { ComposeProvider } from "@/components/compose/compose-context";
import { LicenseIndicator } from "@/components/license-indicator";
import { MailSearchProvider } from "@/components/mail-search/mail-search-context";
import { MailboxProvider } from "@/components/mailbox-provider";
import { MailboxSelector } from "@/components/mailbox-selector";
import { SidebarAside, MobileMenuButton } from "@/components/sidebar-aside";
import { MobileBottomNav } from "@/components/mobile-bottom-nav";
import { SidebarHeader } from "@/components/sidebar-header";
import { SidebarResizeBoundary } from "@/components/sidebar-resize-boundary";
import { SidebarProvider, useSidebar } from "@/components/sidebar-state";
import { ShortcutsProvider } from "@/components/shortcuts";
import { DriveNav } from "./drive-nav";
import { RouteTitle } from "@/components/route-title";

function DriveFrame({ children }: { children: React.ReactNode }) {
	const { t } = useLanguage();
	const { mobile, toggle } = useSidebar();
	// Same grid and sidebar width as the dashboard, so the menu and the search line up and resizing carries over.
	return (
		<div className="mailos-shell grid h-dvh grid-cols-[minmax(0,1fr)] overflow-hidden bg-[#f7f7f7] transition-[grid-template-columns] md:grid-cols-[80px_var(--sidebar-width)_minmax(0,1fr)]" style={{ transitionDuration: "var(--sidebar-transition-duration)" }}>
			<SkipToContent />
			<AppRail />
			<SidebarAside>
				<div className="flex h-full min-h-0 flex-col">
					<div className="shrink-0 px-3 pt-4"><SidebarHeader href="/drive" label={t("bottomNav.drive")} /></div>
					<Suspense fallback={null}><DriveNav onNavigate={mobile ? toggle : undefined} /></Suspense>
				</div>
				<SidebarResizeBoundary />
			</SidebarAside>
			<div className="flex min-h-0 min-w-0 flex-col">
				<header className="flex h-16 w-full shrink-0 items-center gap-3 bg-white pe-4 ps-4 text-sm max-md:ps-1 md:border-b md:border-neutral-200">
					<BackButton className="max-md:-me-2 md:-ms-2" />
					<MobileMenuButton />
					<div id="drive-header-slot" className="flex min-w-0 flex-1 items-center" />
					<LicenseIndicator />
					<MailboxSelector />
				</header>
				<ScreenMain className="focus:outline-none min-h-0 min-w-0 flex-1 overflow-hidden bg-white">{children}</ScreenMain>
				<MobileBottomNav />
			</div>
		</div>
	);
}

export default function DriveLayout({ children }: { children: React.ReactNode }) {
	return (
		<AuthGuard requireFeature="drive">
			<SidebarProvider mobileOverlay>
				<MailboxProvider>
					<ComposeProvider>
						<MailSearchProvider>
							<ShortcutsProvider>
							  <RouteTitle />
								<DriveFrame>{children}</DriveFrame>
							</ShortcutsProvider>
						</MailSearchProvider>
					</ComposeProvider>
				</MailboxProvider>
			</SidebarProvider>
		</AuthGuard>
	);
}
