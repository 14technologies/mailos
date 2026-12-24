"use client";

import { SkipToContent } from "@/components/skip-to-content";
import { BackButton } from "@/components/back-button";
import { AppRail } from "@/components/app-rail";
import { MobileBottomNav } from "@/components/mobile-bottom-nav";
import { ScreenMain } from "@/components/screen-main";
import { MailSearchInput } from "@/components/mail-search/mail-search-input";
import { useLanguage } from "@/components/language-provider";
import { AuthGuard } from "@/components/auth/auth-guard";
import { ComposeProvider } from "@/components/compose/compose-context";
import { FloatingComposer } from "@/components/compose/floating-composer";
import { MailboxProvider } from "@/components/mailbox-provider";
import { MailSearchProvider } from "@/components/mail-search/mail-search-context";
import { MailboxSelector } from "@/components/mailbox-selector";
import { LicenseIndicator } from "@/components/license-indicator";
import { AdminNav } from "@/components/admin-nav";
import { SidebarProvider } from "@/components/sidebar-state";
import clsx from "clsx";
import { usePathname } from "next/navigation";
import { adminPageTitles } from "@/components/admin-page-titles";
import { SidebarAside, MobileMenuButton } from "@/components/sidebar-aside";
import { SidebarResizeBoundary } from "@/components/sidebar-resize-boundary";
import { ShortcutsProvider } from "@/components/shortcuts";
import { RouteTitle } from "@/components/route-title";

const primaryOnlyPrefixes = [
  "/agent",
  "/api-keys",
  "/webhooks",
  "/spam-filter",
  "/backups",
  "/branding",
  "/licenses",
  "/activity",
  "/audit-logs",
  "/general",
  "/ai-usage",
];

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { t } = useLanguage();
  const pathname = usePathname();
  const requirePrimary = primaryOnlyPrefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  const mobileTitleKey = adminPageTitles[pathname];
  const mobileTitle = mobileTitleKey ? t(mobileTitleKey) : undefined;

  return (
    <AuthGuard requireMailbox requireRole="admin" requirePrimary={requirePrimary}>
      <SidebarProvider expandedWidth={256} mobileOverlay>
      <MailboxProvider>
        <ComposeProvider>
          <MailSearchProvider>
          <ShortcutsProvider>
            <RouteTitle />
          <div className="mailos-shell grid h-dvh grid-cols-[minmax(0,1fr)] md:grid-cols-[80px_var(--sidebar-width)_minmax(0,1fr)] overflow-hidden bg-[#f7f7f7] transition-[grid-template-columns]" style={{ transitionDuration: "var(--sidebar-transition-duration)" }}>
            <SkipToContent />
            <AppRail />
            <SidebarAside>
              <div className="h-full">
                <AdminNav />
              </div>
              <SidebarResizeBoundary />
            </SidebarAside>
            <div className="flex min-h-0 min-w-0 flex-col">
              <header className="flex h-16 w-full shrink-0 items-center gap-3 bg-white pe-4 ps-4 text-sm max-md:h-14 max-md:gap-1 max-md:px-2 md:border-b md:border-neutral-200">
                <BackButton className="md:-ms-2" />
                <MobileMenuButton />
                <span className="min-w-0 flex-1 truncate text-lg font-semibold text-neutral-900 md:hidden">{mobileTitle}</span>
                <div className="min-w-0 flex-1 max-md:hidden md:max-w-2xl"><MailSearchInput /></div>
                <span className="flex-1 max-md:hidden" />
                <LicenseIndicator />
                <MailboxSelector />
              </header>
              <ScreenMain className={clsx("focus:outline-none page-flush min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain max-md:bg-white max-md:pb-24 max-md:pt-4 px-6 py-8 scrollbar-gutter-stable md:px-10", mobileTitle && "max-md:[&_h1]:sr-only")}>
                <div className="mx-auto w-full max-w-3xl">{children}</div>
              </ScreenMain>
              <MobileBottomNav />
            </div>
            <FloatingComposer />
          </div>
          </ShortcutsProvider>
          </MailSearchProvider>
        </ComposeProvider>
      </MailboxProvider>
      </SidebarProvider>
    </AuthGuard>
  );
}
