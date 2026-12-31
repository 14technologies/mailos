import { useCallback, useEffect, useState } from "react";
import {
	AUTH_SESSION_CHANGED_EVENT,
	getClientSessionToken,
} from "@/lib/auth/client";
import type {
	CalendarReminderEvent,
	MessageRealtimeState,
	NewMessageEvent,
	RealtimeChannelMessage,
} from "./message-realtime-types";
import {
	getRealtimeWebSocketUrl,
	getReconnectDelay,
	parseCalendarReminderEvent,
	parseNewMessageEvent,
	REALTIME_FALLBACK_INTERVAL_MS,
	REALTIME_HEARTBEAT_INTERVAL_MS,
	REALTIME_REVISION_INTERVAL_MS,
	REALTIME_HIDDEN_REVISION_INTERVAL_MS,
	showBrowserCalendarReminder,
	showBrowserNewMessageNotification,
} from "./message-realtime-utils";

/** A reminder stays on screen longer than a new-mail popup: the event is about to start. */
const REMINDER_VISIBLE_MS = 120_000;
const MAX_VISIBLE_REMINDERS = 3;

export function useMessagePolling(): MessageRealtimeState {
	const [notification, setNotification] = useState<NewMessageEvent | null>(null);
	const dismissNotification = useCallback(() => setNotification(null), []);
	const [reminders, setReminders] = useState<CalendarReminderEvent[]>([]);
	const dismissReminder = useCallback((eventId: string) => setReminders((current) => current.filter((item) => item.eventId !== eventId)), []);

	useEffect(() => {
		let socket: WebSocket | null = null;
		let channel: BroadcastChannel | null = null;
		let lockAbort: AbortController | null = null;
		let releaseLeader: (() => void) | null = null;
		let reconnectTimer: number | null = null;
		let heartbeatTimer: number | null = null;
		let revisionTimer: number | null = null;
		let lastFocusRefresh = -Infinity;
		let fallbackTimer: number | null = null;
		let reconnectAttempt = 0;
		let revision: string | null = null;
		let connected = false;
		let leader = false;
		let sessionToken = getClientSessionToken();
		let stopped = false;

		function dispatchMessagesChanged() {
			window.dispatchEvent(new CustomEvent("mailos:messages-changed", { detail: { realtime: true } }));
		}

		function clearConnectionTimers() {
			if (reconnectTimer) window.clearTimeout(reconnectTimer);
			if (heartbeatTimer) window.clearInterval(heartbeatTimer);
			if (revisionTimer) window.clearTimeout(revisionTimer);
			reconnectTimer = null;
			heartbeatTimer = null;
			revisionTimer = null;
		}

		function startFallbackRefresh() {
			if (fallbackTimer) return;
			fallbackTimer = window.setInterval(() => {
				if (!connected && getClientSessionToken() && navigator.onLine !== false && document.visibilityState === "visible") dispatchMessagesChanged();
			}, REALTIME_FALLBACK_INTERVAL_MS);
		}

		function setConnected(value: boolean) {
			connected = value;
			if (value) {
				if (fallbackTimer) window.clearInterval(fallbackTimer);
				fallbackTimer = null;
			} else {
				startFallbackRefresh();
			}
			if (leader) channel?.postMessage({ type: "status", connected: value } satisfies RealtimeChannelMessage);
		}

		function handleNotification(payload: string, fromSocket: boolean) {
			try {
				const parsed = JSON.parse(payload) as { type?: string; revision?: string; changed?: boolean; draftId?: string; mailboxId?: string };
				if (parsed.type === "revision" && typeof parsed.revision === "string") {
					revision = parsed.revision;
					if (parsed.changed) {
						dispatchMessagesChanged();
						if (fromSocket) channel?.postMessage({ type: "refresh" } satisfies RealtimeChannelMessage);
					}
					return;
				}
				if (parsed.type === "agent_draft" && parsed.draftId && parsed.mailboxId) {
					window.dispatchEvent(new CustomEvent("mailos:agent-draft", { detail: parsed }));
					dispatchMessagesChanged();
					if (fromSocket) channel?.postMessage({ type: "notification", payload } satisfies RealtimeChannelMessage);
					return;
				}
			} catch { return; }
			const reminder = parseCalendarReminderEvent(payload);
			if (reminder) {
				setReminders((current) => [reminder, ...current.filter((item) => item.eventId !== reminder.eventId)].slice(0, MAX_VISIBLE_REMINDERS));
				window.setTimeout(() => dismissReminder(reminder.eventId), REMINDER_VISIBLE_MS);
				if (fromSocket) {
					void showBrowserCalendarReminder(reminder);
					channel?.postMessage({ type: "notification", payload } satisfies RealtimeChannelMessage);
				}
				return;
			}
			const event = parseNewMessageEvent(payload);
			if (!event) return;
			dispatchMessagesChanged();
			setNotification(event);
			if (fromSocket) {
				void showBrowserNewMessageNotification(event);
				channel?.postMessage({ type: "notification", payload } satisfies RealtimeChannelMessage);
			}
		}

		function sendHeartbeat() {
			if (socket?.readyState === WebSocket.OPEN) socket.send("ping");
		}

		function pollRevision() {
			if (revisionTimer !== null) window.clearTimeout(revisionTimer);
			revisionTimer = null;
			if (socket?.readyState !== WebSocket.OPEN) return;
			socket.send(JSON.stringify({ type: "ping", revision }));
			revisionTimer = window.setTimeout(pollRevision, document.visibilityState === "visible" ? REALTIME_REVISION_INTERVAL_MS : REALTIME_HIDDEN_REVISION_INTERVAL_MS);
		}

		function scheduleReconnect() {
			setConnected(false);
			if (stopped || !leader || !getClientSessionToken() || navigator.onLine === false) return;
			const delay = getReconnectDelay(reconnectAttempt);
			reconnectAttempt += 1;
			reconnectTimer = window.setTimeout(connect, delay);
		}

		function connect() {
			clearConnectionTimers();
			if (stopped || !leader || !getClientSessionToken() || navigator.onLine === false) return;

			socket = new WebSocket(getRealtimeWebSocketUrl());
			socket.onopen = () => {
				reconnectAttempt = 0;
				revision = null;
				setConnected(true);
				dispatchMessagesChanged();
				pollRevision();
				heartbeatTimer = window.setInterval(sendHeartbeat, REALTIME_HEARTBEAT_INTERVAL_MS);
			};
			socket.onmessage = (message) => {
				if (message.data === "pong" || typeof message.data !== "string") return;
				handleNotification(message.data, true);
			};
			socket.onerror = () => socket?.close();
			socket.onclose = () => {
				clearConnectionTimers();
				scheduleReconnect();
			};
		}

		function requestLeadership() {
			if (stopped || !getClientSessionToken()) return;
			if (!channel || !navigator.locks) {
				leader = true;
				connect();
				return;
			}
			lockAbort = new AbortController();
			void navigator.locks.request("mailos:realtime", { signal: lockAbort.signal }, async () => {
				if (stopped || !getClientSessionToken()) return;
				await new Promise<void>((resolve) => {
					releaseLeader = resolve;
					leader = true;
					connect();
				});
				leader = false;
				releaseLeader = null;
			}).catch(() => {});
		}

		function restartForSessionChange() {
			sessionToken = getClientSessionToken();
			if (socket) {
				socket.onclose = null;
				socket.close(1000, "Session changed");
				socket = null;
			}
			clearConnectionTimers();
			setConnected(false);
			lockAbort?.abort();
			releaseLeader?.();
			leader = false;
			reconnectAttempt = 0;
			revision = null;
			setNotification(null);
			setReminders([]);
			requestLeadership();
		}

		function onChannelMessage(event: MessageEvent<RealtimeChannelMessage>) {
			const message = event.data;
			if (message?.type === "status_request" && leader) {
				channel?.postMessage({ type: "status", connected } satisfies RealtimeChannelMessage);
			} else if (message?.type === "status" && !leader) {
				setConnected(message.connected);
				if (message.connected) dispatchMessagesChanged();
			} else if (message?.type === "notification" && !leader) {
				handleNotification(message.payload, false);
			} else if (message?.type === "refresh") {
				dispatchMessagesChanged();
			}
		}

		function onLocalMessagesChanged(event: Event) {
			if ((event as CustomEvent<{ realtime?: boolean }>).detail?.realtime) return;
			channel?.postMessage({ type: "refresh" } satisfies RealtimeChannelMessage);
		}

		function onVisibilityChange() {
			if (document.visibilityState !== "visible" || !getClientSessionToken() || navigator.onLine === false) return;
			// A tab can emit both focus and visibilitychange; refresh once.
			const now = Date.now();
			if (now - lastFocusRefresh < 1_000) return;
			lastFocusRefresh = now;
			dispatchMessagesChanged();
			if (leader && socket?.readyState === WebSocket.OPEN) pollRevision();
		}

		function onOnline() {
			if (stopped || !getClientSessionToken()) return;
			if (leader && (!socket || socket.readyState === WebSocket.CLOSED)) connect();
			onVisibilityChange();
		}

		function onStorageChange() {
			if (sessionToken !== getClientSessionToken()) restartForSessionChange();
		}

		if (typeof BroadcastChannel !== "undefined") {
			channel = new BroadcastChannel("mailos:realtime");
			channel.onmessage = onChannelMessage;
			channel.postMessage({ type: "status_request" } satisfies RealtimeChannelMessage);
		}
		window.addEventListener(AUTH_SESSION_CHANGED_EVENT, restartForSessionChange);
		window.addEventListener("storage", onStorageChange);
		window.addEventListener("mailos:messages-changed", onLocalMessagesChanged);
		document.addEventListener("visibilitychange", onVisibilityChange);
		window.addEventListener("focus", onVisibilityChange);
		window.addEventListener("online", onOnline);
		startFallbackRefresh();
		requestLeadership();

		return () => {
			stopped = true;
			window.removeEventListener(AUTH_SESSION_CHANGED_EVENT, restartForSessionChange);
			window.removeEventListener("storage", onStorageChange);
			window.removeEventListener("mailos:messages-changed", onLocalMessagesChanged);
			document.removeEventListener("visibilitychange", onVisibilityChange);
			window.removeEventListener("focus", onVisibilityChange);
			window.removeEventListener("online", onOnline);
			if (leader) channel?.postMessage({ type: "status", connected: false } satisfies RealtimeChannelMessage);
			lockAbort?.abort();
			releaseLeader?.();
			clearConnectionTimers();
			if (fallbackTimer) window.clearInterval(fallbackTimer);
			channel?.close();
			if (socket) {
				socket.onclose = null;
				socket.close(1000, "Client closed");
			}
		};
	}, [dismissReminder]);

	useEffect(() => {
		if (!notification) return;
		const timer = window.setTimeout(() => setNotification(null), 8_000);
		return () => window.clearTimeout(timer);
	}, [notification]);

	return { notification, dismissNotification, reminders, dismissReminder };
}
