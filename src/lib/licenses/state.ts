import { eq, getTableColumns } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { licenseSettings } from "@/db/schema";
import type { LicenseLifetime, StoredLicense } from "./types";

export const LICENSE_SETTINGS_ID = "default";

/** Paid features keep working this long after a plan's end date, so a late renewal interrupts nobody. */
export const LICENSE_GRACE_DAYS = 7;
const GRACE_MS = LICENSE_GRACE_DAYS * 24 * 60 * 60 * 1000;

/**
 * The stored license row, or null before the first one is written. A new release runs before the admin presses
 * Update database, so a column that does not exist yet reads as null instead of taking the plan away.
 */
export async function readStoredLicense(db: AppDatabase): Promise<StoredLicense | null> {
	const { licenseKeyEncrypted, licenseProof, ...base } = getTableColumns(licenseSettings);
	const all = { ...base, licenseProof, licenseKeyEncrypted };
	let failure: unknown;
	for (const columns of [all, { ...base, licenseProof }, base] as (typeof all)[]) {
		try {
			const [row] = await db.select(columns).from(licenseSettings).where(eq(licenseSettings.id, LICENSE_SETTINGS_ID)).limit(1);
			return row ? { ...row, licenseProof: row.licenseProof ?? null, licenseKeyEncrypted: row.licenseKeyEncrypted ?? null } : null;
		} catch (error) {
			failure = error;
		}
	}
	throw failure;
}

/** What the store last signed about the plan's dates; null when there is no readable reply. */
function readProofDates(proof: string | null): { expires: number | null; checkedAt: number | null } | null {
	if (!proof) return null;
	try {
		const { token } = JSON.parse(proof) as { token?: unknown };
		const reply = JSON.parse(String(token)) as { expires?: unknown; checked_at?: unknown };
		return {
			expires: typeof reply.expires === "number" && reply.expires > 0 ? reply.expires * 1000 : null,
			checkedAt: typeof reply.checked_at === "number" ? reply.checked_at * 1000 : null,
		};
	} catch {
		return null;
	}
}

/**
 * The one place that decides whether a stored license still unlocks its plan:
 * - no signed reply (activated before MailOS kept them): it keeps working, and the admin is asked to check it once;
 * - no end date (lifetime): it never ends;
 * - an end date: it pauses after the grace days. With a saved key MailOS asks the store every day, so it waits for
 *   the store to say after that date that the plan was not renewed; an unreachable store never pauses anything.
 */
export function evaluateLicense(row: Pick<StoredLicense, "plan" | "state" | "licenseProof" | "licenseKeyEncrypted">, now = Date.now()): LicenseLifetime {
	const dates = readProofDates(row.licenseProof);
	const expires = dates?.expires ?? null;
	const paid = row.plan === "pro" || row.plan === "team";
	const confirmed = !row.licenseKeyEncrypted || (dates?.checkedAt ?? 0) >= (expires ?? 0);
	const ended = expires !== null && now >= expires + GRACE_MS && confirmed;
	const active = paid && row.state === "active" && !ended;
	return {
		active,
		state: row.state === "active" && ended ? "expired" : row.state,
		expiresAt: expires === null ? null : new Date(expires),
		pausesAt: expires === null ? null : new Date(expires + GRACE_MS),
		lifetime: dates !== null && expires === null,
		needsCheck: active && (dates === null || (expires !== null && !row.licenseKeyEncrypted)),
	};
}
