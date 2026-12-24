"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LogIn, LogOut, Mail, Send, ShieldCheck } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ACTIVITY_FILTERS,
  fetchActivity,
  formatActivityDate,
  getActivityDetails,
  getActivityLabel,
  getActivityMetadata,
} from "./utils";
import type { ActivityFilter } from "./types";

const SIGN_IN_ACTIONS = new Set(["auth.login", "auth.passkey_verified", "auth.device_login"]);

function getActivityIcon(action: string) {
  if (action === "auth.logout") return LogOut;
  if (SIGN_IN_ACTIONS.has(action)) return LogIn;
  if (action.startsWith("auth.")) return ShieldCheck;
  return action === "email.send" ? Send : Mail;
}

export default function ActivityPage() {
  const { t } = useLanguage();
  const [show, setShow] = useState<ActivityFilter>("sign-ins");
  const activity = useQuery({
    queryKey: ["activity", show],
    queryFn: () => fetchActivity(show),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-medium text-neutral-900">{t("activity.title")}</h1>
          <p className="mt-1 text-sm text-neutral-500">
            {t("activity.description")}
          </p>
        </div>
        <Select
          aria-label={t("activity.show")}
          value={show}
          onChange={(event) => setShow(event.target.value as ActivityFilter)}
          containerClassName="h-11 w-full bg-white px-0 sm:w-auto"
          className="px-3 text-sm"
        >
          {ACTIVITY_FILTERS.map((filter) => (
            <option key={filter.value} value={filter.value}>{t(filter.labelKey)}</option>
          ))}
        </Select>
      </div>

      {activity.isError && (
        <p role="alert" className="text-sm text-red-600">{t("activity.loadFailed")}</p>
      )}

      <section role="region" tabIndex={0} aria-label={t("activity.title")} className="overflow-x-auto rounded-3xl bg-white">
        <table className="w-full min-w-[840px] table-fixed text-left">
          <thead className="border-b border-neutral-100 bg-neutral-50 text-xs font-semibold uppercase tracking-wide text-neutral-500">
            <tr>
              <th scope="col" className="w-52 px-5 py-3">{t("activity.col.activity")}</th>
              <th scope="col" className="px-5 py-3">{t("activity.col.user")}</th>
              <th scope="col" className="w-64 px-5 py-3">{t("activity.col.details")}</th>
              <th scope="col" className="w-48 px-5 py-3">{t("activity.col.time")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {activity.isLoading &&
              Array.from({ length: 7 }, (_, index) => (
                <tr key={index}>
                  <td className="px-5 py-4">
                    <Skeleton className="h-6 w-20" />
                  </td>
                  <td className="px-5 py-4">
                    <Skeleton className="h-9 w-48" />
                  </td>
                  <td className="px-5 py-4">
                    <Skeleton className="h-9 w-40" />
                  </td>
                  <td className="px-5 py-4">
                    <Skeleton className="h-4 w-32" />
                  </td>
                </tr>
              ))}
            {activity.isSuccess && (activity.data ?? []).length === 0 && (
              <tr>
                <td colSpan={4} className="px-5 py-4 text-sm text-neutral-500">
                  {t("activity.none")}
                </td>
              </tr>
            )}
            {(activity.data ?? []).map((log) => {
              const metadata = getActivityMetadata(log);
              const Icon = getActivityIcon(log.action);
              const details = getActivityDetails(log, t);
              const isSignIn = SIGN_IN_ACTIONS.has(log.action) || log.action === "auth.logout";
              const hasDevice = isSignIn || !!metadata.device;
              return (
                <tr key={log.id} className="align-top hover:bg-neutral-50/70">
                  <td className="px-5 py-4">
                    <Badge variant="outline" className="gap-1 text-xs font-medium normal-case">
                      <Icon className="h-3 w-3 shrink-0" />
                      {getActivityLabel(log, t)}
                    </Badge>
                  </td>
                  <td className="px-5 py-4">
                    <p className="flex flex-col truncate no-font-mono">
                      <span>{log.actorEmail ?? t("activity.unknownEmail")}</span>
                    </p>
                    {hasDevice && (
                      <small className="text-neutral-500">
                        {metadata.city || t("activity.unknownCity")} •{" "}
                        {metadata.country || t("activity.unknownCountry")}
                      </small>
                    )}
                  </td>
                  <td className="px-5 py-4">
                    {details.map((detail) => (
                      <p key={detail} className="break-words text-sm no-font-mono">{detail}</p>
                    ))}
                    {hasDevice && (
                      <>
                        <p className="flex flex-col truncate no-font-mono">
                          {metadata.device ?? t("activity.unknownDevice")}
                        </p>
                        <small className="text-neutral-500">
                          {metadata.platform || t("activity.unknownPlatform")} •{" "}
                          {metadata.ipAddress ?? t("activity.unknownIp")}
                        </small>
                      </>
                    )}
                  </td>
                  <td className="px-5 py-4 text-sm text-neutral-500">
                    {formatActivityDate(log.createdAt)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
