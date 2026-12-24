"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { Switch } from "@/components/ui/switch";
import {
	disablePushNotifications,
	enablePushNotifications,
	getPushState,
	needsHomeScreenForPush,
} from "@/lib/push/client";
import type { TranslationKey } from "@/lib/i18n/types";

type State = {
	loading: boolean;
	supported: boolean;
	configured: boolean;
	permission: NotificationPermission | "unsupported";
	subscribed: boolean;
	needsHomeScreen: boolean;
	error: TranslationKey | null;
};

const initialState: State = {
	loading: true,
	supported: false,
	configured: false,
	permission: "unsupported",
	subscribed: false,
	needsHomeScreen: false,
	error: null,
};

function descriptionKey(state: State): TranslationKey {
	if (state.loading && !state.supported) return "settings.push.description";
	if (state.needsHomeScreen) return "settings.push.homeScreen";
	if (!state.supported) return "settings.push.unsupported";
	if (state.permission === "denied") return "settings.push.blocked";
	if (!state.configured) return "settings.push.unavailable";
	return "settings.push.description";
}

export function PushNotificationSettings() {
	const { t } = useLanguage();
	const [state, setState] = useState<State>(initialState);

	useEffect(() => {
		let cancelled = false;
		getPushState()
			.then((next) => {
				if (!cancelled) setState({ ...next, needsHomeScreen: needsHomeScreenForPush(), loading: false, error: null });
			})
			.catch((error) => {
				console.warn("Push notification settings could not be loaded", error);
				if (!cancelled) setState((current) => ({ ...current, supported: true, configured: true, loading: false, error: "settings.push.loadFailed" }));
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const disabled =
		state.loading ||
		!state.supported ||
		(!state.configured && !state.subscribed) ||
		(state.permission === "denied" && !state.subscribed);

	return (
		<div>
			<label className="flex items-start gap-3 rounded-xl bg-neutral-50 p-4">
				<span className="flex-1">
					<span className="block text-sm font-medium text-neutral-900">{t("settings.push.title")}</span>
					<span className="mt-1 block text-sm text-neutral-500">{t(descriptionKey(state))}</span>
				</span>
				<Switch
					checked={state.subscribed}
					disabled={disabled}
					onCheckedChange={(enabled) => {
						setState((current) => ({ ...current, loading: true, error: null }));
						void (enabled ? enablePushNotifications() : disablePushNotifications())
							.then(() => getPushState())
							.then((next) => setState((current) => ({ ...current, ...next, loading: false, error: null })))
							.catch((error) => {
								console.warn("Push notifications could not be changed", error);
								const permission = typeof Notification === "undefined" ? "unsupported" : Notification.permission;
								setState((current) => ({
									...current,
									permission,
									loading: false,
									// A refusal already shows in the description.
									error: permission === "denied" ? null : "settings.push.updateFailed",
								}));
							});
					}}
					aria-label={t("settings.push.title")}
				/>
			</label>
			{state.error && <p role="alert" className="mt-2 px-4 text-sm text-red-600">{t(state.error)}</p>}
		</div>
	);
}
