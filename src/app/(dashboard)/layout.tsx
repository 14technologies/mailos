"use client";

import { SkipToContent } from "@/components/skip-to-content";
import { BackButton } from "@/components/back-button";
import { AppRail } from "@/components/app-rail";
import { hasMailSidebar } from "@/components/app-sections";
import { ScreenMain } from "@/components/screen-main";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { isMessageReadingPath } from "@/components/messages/reading-path";
import {  Sparkles } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { AuthGuard } from "@/components/auth/auth-guard";
import { ComposeProvider } from "@/components/compose/compose-context";
import { FloatingComposer } from "@/components/compose/floating-composer";
import { MailSearchInput } from "@/components/mail-search/mail-search-input";
import { MailSearchProvider } from "@/components/mail-search/mail-search-context";
import { MailboxProvider } from "@/components/mailbox-provider";
import { MailboxSelector } from "@/components/mailbox-selector";
import { AgentPanel } from "@/components/agent/agent-panel";
import { AssistantOpenContext } from "@/components/agent/assistant-open-state";
import { Button } from "@/components/ui/button";
import { DnsSkippedBanner } from "@/components/dns-skipped-banner";
import { TurnOnSendingBanner } from "@/components/turn-on-sending-banner";
import { LicenseIndicator } from "@/components/license-indicator";
import { DashboardNav } from "@/components/dashboard-nav";
import { SidebarProvider } from "@/components/sidebar-state";
import { SidebarAside, MobileMenuButton } from "@/components/sidebar-aside";
import { MobileBottomNav } from "@/components/mobile-bottom-nav";
import { SidebarResizeBoundary } from "@/components/sidebar-resize-boundary";
import { ShortcutsProvider } from "@/components/shortcuts";
import clsx from "clsx";
import { useDashboardState } from "./dashboard-state";
import { useAssistantAvailability } from "./use-assistant-availability";
import { RouteTitle } from "@/components/route-title";
import { useAppBadge } from "@/hooks/use-app-badge";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { t } = useLanguage();
  const { assistantOpen, setAssistantOpen, assistantFullSize, setAssistantFullSize } = useDashboardState();
  const assistantEnabled = useAssistantAvailability();
  const assistantVisible = assistantEnabled === true && assistantOpen;
  // Phones read an open message full screen, like Gmail: the message's own bar replaces the search bar.
  const pathname = usePathname() ?? "";
  const reading = isMessageReadingPath(pathname);
  // Contacts and Campaigns use the whole page; on phones their own title replaces the mail search.
  const mailSidebar = hasMailSidebar(pathname);
  useAppBadge();

  useEffect(() => {
    if (assistantEnabled === false && (assistantOpen || assistantFullSize)) {
      setAssistantOpen(false);
      setAssistantFullSize(false);
    }
  }, [assistantEnabled, assistantOpen, assistantFullSize, setAssistantOpen, setAssistantFullSize]);

  return (
    <AuthGuard>
      <SidebarProvider mobileOverlay>
        <MailboxProvider>
          <ComposeProvider>
            <MailSearchProvider>
              <ShortcutsProvider>
                <RouteTitle />
                <div className={clsx("mailos-shell grid h-dvh grid-cols-[minmax(0,1fr)] overflow-hidden bg-[#f7f7f7] transition-[grid-template-columns]", mailSidebar ? "md:grid-cols-[80px_var(--sidebar-width)_minmax(0,1fr)]" : "mailos-shell-wide md:grid-cols-[80px_minmax(0,1fr)]")} style={{ transitionDuration: "var(--sidebar-transition-duration)" }}>
                  <SkipToContent />
                  <AppRail />
                  <SidebarAside className={mailSidebar ? undefined : "md:hidden"}>
                    <div className="h-full">
                      <DashboardNav />
                    </div>
                    <SidebarResizeBoundary />
                  </SidebarAside>
                  <div className="flex min-h-0 min-w-0 flex-col">
                    {/* Phones: one bar with the menu, the search and the inbox picture. */}
                    <header className={clsx(reading && "max-md:hidden", "flex h-16 w-full shrink-0 items-center gap-3 bg-white pe-4 ps-4 text-sm md:border-b md:border-neutral-200", mailSidebar ? "mailos-mobile-searchbar max-md:mx-auto max-md:my-2 max-md:h-12 max-md:w-[calc(100%-1rem)] max-md:gap-1 max-md:rounded-full max-md:px-1" : "max-md:h-14 max-md:px-2")}>
                      <BackButton className="max-md:-me-2 md:-ms-2" />
                      {mailSidebar && <MobileMenuButton />}
                      <div className={clsx("min-w-0 flex-1 md:max-w-2xl", !mailSidebar && "max-md:hidden")}><MailSearchInput mobileBar /></div>
                      <span className={clsx("flex-1", mailSidebar && "max-md:hidden")} />
                      <LicenseIndicator />
                      {assistantEnabled && <Button type="button" variant="ghost" size="sm" className={assistantOpen ? "bg-blue-50 text-blue-700" : "text-neutral-600"} onClick={() => { setAssistantOpen((current) => !current); setAssistantFullSize(false); }} aria-label={assistantOpen ? t("agent.assistant.close") : t("agent.assistant.open")} aria-expanded={assistantOpen} aria-controls="email-assistant-panel"><Sparkles className="h-5 w-5" /></Button>}
                      <MailboxSelector />
                    </header>
                    <DnsSkippedBanner />
                    <TurnOnSendingBanner />
                    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
                      <AssistantOpenContext.Provider value={assistantVisible}>
                        <ScreenMain className="focus:outline-none min-h-0 min-w-0 flex-1 overflow-y-auto bg-white overscroll-contain scrollbar-gutter-stable" aria-hidden={assistantVisible && assistantFullSize} inert={assistantVisible && assistantFullSize}>
                          {children}
                        </ScreenMain>
                      </AssistantOpenContext.Provider>
                      <aside className={clsx("min-h-0 min-w-0 shrink-0 overflow-hidden transition-[width] duration-300 ease-in-out motion-reduce:transition-none", assistantVisible ? clsx("pb-2 pe-2 max-md:p-0", !assistantFullSize && "ps-4") : "opacity-0")} style={{ width: assistantVisible ? assistantFullSize ? "100%" : "min(390px, 100%)" : "0px" }} aria-hidden={!assistantVisible} inert={!assistantVisible}>
                        {assistantEnabled && <AgentPanel open={assistantVisible} fullSize={assistantFullSize} onToggleFullSize={() => setAssistantFullSize((current) => !current)} onClose={() => { setAssistantOpen(false); setAssistantFullSize(false); }} />}
                      </aside>
                    </div>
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
