"use client";

import { SkipToContent } from "@/components/skip-to-content";
import { BackButton } from "@/components/back-button";
import { AppRail } from "@/components/app-rail";
import { MobileBottomNav } from "@/components/mobile-bottom-nav";
import { SettingsNav } from "@/components/settings/settings-nav";
import { SidebarResizeBoundary } from "@/components/sidebar-resize-boundary";
import { ScreenMain } from "@/components/screen-main";
import Link from "next/link";
import { HelpCircle } from "@/components/icons";
import { AuthGuard } from "@/components/auth/auth-guard";
import { ComposeProvider } from "@/components/compose/compose-context";
import { FloatingComposer } from "@/components/compose/floating-composer";
import { MailSearchInput } from "@/components/mail-search/mail-search-input";
import { MailSearchProvider } from "@/components/mail-search/mail-search-context";
import { MailboxProvider } from "@/components/mailbox-provider";
import { MailboxSelector } from "@/components/mailbox-selector";
import { LicenseIndicator } from "@/components/license-indicator";
import { SidebarProvider } from "@/components/sidebar-state";
import { ShortcutsProvider } from "@/components/shortcuts";
import { SidebarAside } from "@/components/sidebar-aside";
import { RouteTitle } from "@/components/route-title";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AuthGuard>
      <SidebarProvider mobileOverlay>
        <MailboxProvider>
          <ComposeProvider>
            <MailSearchProvider>
              <ShortcutsProvider>
                <RouteTitle />
                <div className="mailos-shell grid h-dvh grid-cols-[minmax(0,1fr)] md:grid-cols-[80px_var(--sidebar-width)_minmax(0,1fr)] overflow-hidden bg-[#f7f7f7] transition-[grid-template-columns]" style={{ transitionDuration: "var(--sidebar-transition-duration)" }}>
                  <SkipToContent />
                  <AppRail />
                  <SidebarAside>
                    <SettingsNav />
                    <SidebarResizeBoundary />
                  </SidebarAside>
                  <div className="flex min-h-0 min-w-0 flex-col">
                    <header className="flex h-16 w-full shrink-0 items-center gap-3 bg-white pe-4 ps-4 text-sm max-md:h-14 max-md:justify-between max-md:px-2 md:border-b md:border-neutral-200">
                      <BackButton className="md:-ms-2" />
                      <div className="min-w-0 flex-1 max-md:hidden md:max-w-2xl"><MailSearchInput /></div>
                      <span className="flex-1" />
                      <LicenseIndicator />
                      <MailboxSelector />
                    </header>
                    <ScreenMain className="focus:outline-none page-flush min-h-0 flex-1 overflow-y-auto max-md:bg-white overscroll-contain scrollbar-gutter-stable">
                      {children}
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
