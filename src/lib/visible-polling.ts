/** Repeated read-only refreshes need not use the server while nobody can see the page.
 * The caller does its initial load. Polls run serially, and a returning tab refreshes
 * immediately once an interval has elapsed. An in-progress request is never duplicated.
 */
export function startVisiblePolling(poll: () => Promise<unknown> | unknown, intervalMs: number): () => void {
	let timer: number | undefined;
	let stopped = false;
	let inFlight = false;
	let nextDue = Date.now() + intervalMs;

	function eligible() {
		return document.visibilityState === "visible" && navigator.onLine !== false;
	}

	function cancelTimer() {
		if (timer !== undefined) window.clearTimeout(timer);
		timer = undefined;
	}

	function schedule() {
		cancelTimer();
		if (stopped || inFlight || !eligible()) return;
		timer = window.setTimeout(run, Math.max(0, nextDue - Date.now()));
	}

	async function run() {
		timer = undefined;
		if (stopped || inFlight || !eligible()) return;
		inFlight = true;
		try {
			await poll();
		} catch {
			// The caller reports actionable errors; a transient error must not create extra polls.
		} finally {
			inFlight = false;
			nextDue = Date.now() + intervalMs;
			schedule();
		}
	}

	document.addEventListener("visibilitychange", schedule);
	window.addEventListener("online", schedule);
	window.addEventListener("offline", schedule);
	schedule();

	return () => {
		stopped = true;
		cancelTimer();
		document.removeEventListener("visibilitychange", schedule);
		window.removeEventListener("online", schedule);
		window.removeEventListener("offline", schedule);
	};
}
