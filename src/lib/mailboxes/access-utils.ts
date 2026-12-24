import type { AppDatabase } from "@/db";
import { evaluateLicense, readStoredLicense } from "@/lib/licenses/state";

export async function isTeamMailboxSharingEnabled(db: AppDatabase): Promise<boolean> {
	try {
		const license = await readStoredLicense(db);
		return license?.plan === "team" && evaluateLicense(license).active;
	} catch {
		return false;
	}
}
