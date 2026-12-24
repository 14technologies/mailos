"use client";

import packageJson from "../../package.json";
import { useSidebar } from "./sidebar-state";
import { useShortcuts } from "./shortcuts";
import Link from "next/link";
import { HelpCircle, Keyboard, Settings, ShieldCheck } from "@/components/icons";
import { useCurrentUser } from "@/hooks/use-current-user";
import { USER_GUIDE_URL } from "@/lib/help";
import { useLanguage } from "./language-provider";

export function SidebarFooter() {
	const { t } = useLanguage();
	const user = useCurrentUser();
	const { minimal, mobile } = useSidebar();
	const { openHelpModal, shortcutsEnabled, shortcutsPreferenceLoading } = useShortcuts();
	if (minimal) return null;

  return (
    <div className="px-1 pt-3 flex flex-col gap-2">
      {mobile && (
        <nav aria-label={t("navigation.more")} className="border-t border-neutral-200 pt-2">
          {[
            { href: "/settings", label: t("settings.nav.settings"), icon: Settings },
            ...(user?.role === "admin" ? [{ href: "/admin", label: t("account.admin"), icon: ShieldCheck }] : []),
            { href: USER_GUIDE_URL, label: t("navigation.help"), icon: HelpCircle },
          ].map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} {...(href === USER_GUIDE_URL ? { target: "_blank", rel: "noreferrer" } : {})} className="flex min-h-11 items-center gap-3 px-1 text-base text-neutral-700"><Icon size={20} />{label}</Link>
          ))}
        </nav>
      )}
      {/* Keyboard shortcuts mean nothing on a phone. */}
      {shortcutsEnabled && !shortcutsPreferenceLoading && !mobile && (
        <button
          type="button"
          onClick={openHelpModal}
          className="flex items-center justify-between w-full px-2.5 py-1.5 text-xs text-neutral-500 hover:text-neutral-800 hover:bg-neutral-200/60 rounded-lg transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <Keyboard className="w-3.5 h-3.5 text-neutral-400" />
            {t("navigation.shortcuts")}
          </span>
          <kbd className="px-1.5 py-0.5 font-mono text-[10px] bg-white border border-neutral-200 rounded text-neutral-500 shadow-2xs">
            ?
          </kbd>
        </button>
      )}
      <PoweredBy />
    </div>
  );
}

/** The "MailOS by 14 Technologies" credit, shared by the mail and Drive sidebars. */
export function PoweredBy({ className = "px-1" }: { className?: string }) {
	return (
      <p className={`${className} text-[11px] text-neutral-500`}>
        <a
          href="https://14technologies.com/products/mailos/"
          target="_blank"
          className="hover:underline text-neutral-500"
          rel="noreferrer"
        >
          MailOS by 14 Technologies · v{packageJson.version}
        </a>
      </p>
	);
}
