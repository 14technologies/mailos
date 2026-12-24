import { and, eq } from "drizzle-orm";
import packageJson from "../../../package.json";
import { getDb } from "@/db";
import { licenseSettings } from "@/db/schema";
import { decryptStoredSecret, encryptStoredSecret } from "@/lib/security/stored-secret";
import { callFourteenLicenseApi, LicenseRefusedError, siteFromUrl } from "./fourteen";
import { FREE_ACCOUNT_LIMIT, type MailosPlan } from "./mailos-plans";
import { evaluateLicense, LICENSE_SETTINGS_ID, readStoredLicense } from "./state";
import type { LicenseEntitlements, LicenseStatus, PaymugLicenseAction, PaymugLicenseResponse, StoredLicense } from "./types";
import { hashLicenseKey, parseFeatures } from "./utils";

const KEY_PURPOSE = "license-key";

async function getOrCreateLicenseSettings(env: CloudflareEnv): Promise<StoredLicense> {
	const db = getDb(env);
	// Read first: the common path is a licensed or already-initialized install,
	// and an upsert on every request is a write on the read path.
	const existing = await readStoredLicense(db);
	if (existing) return existing;

	await db
		.insert(licenseSettings)
		.values({ id: LICENSE_SETTINGS_ID, instanceId: crypto.randomUUID() })
		.onConflictDoNothing({ target: licenseSettings.id });
	const settings = await readStoredLicense(db);
	if (!settings) throw new Error("Unable to initialize license settings");
	return settings;
}

function toLicenseStatus(settings: StoredLicense, now = Date.now()): LicenseStatus {
	const lifetime = evaluateLicense(settings, now);
	return {
		...lifetime,
		plan: lifetime.active ? settings.plan : "community",
		licensedPlan: settings.plan,
		features: parseFeatures(settings.features),
		seatLimit: lifetime.active ? (settings.plan === "pro" ? settings.seatLimit : null) : FREE_ACCOUNT_LIMIT,
		instanceId: settings.instanceId,
		instanceUrl: settings.instanceUrl,
		keySaved: !!settings.licenseKeyEncrypted,
		activatedAt: settings.activatedAt,
		validatedAt: settings.validatedAt,
	};
}

export async function getLicenseStatus(env: CloudflareEnv): Promise<LicenseStatus> {
	return toLicenseStatus(await getOrCreateLicenseSettings(env));
}

export async function getLicenseEntitlements(env: CloudflareEnv): Promise<LicenseEntitlements> {
	try {
		const status = await getLicenseStatus(env);
		// Pro adds accounts up to its seat limit; Team is unlimited and also unlocks shared mailboxes.
		return {
			plan: status.plan,
			canCustomizeBranding: status.active,
			canManageAccounts: status.active,
			canShareMailboxes: status.active && status.plan === "team",
			accountSeatLimit: status.seatLimit,
			canForwardEmail: status.active,
		};
	} catch {
		return { plan: "community", canCustomizeBranding: false, canManageAccounts: false, canShareMailboxes: false, accountSeatLimit: FREE_ACCOUNT_LIMIT, canForwardEmail: false };
	}
}

/** The license server's signed reply for an active license, or null. Anyone may read it; only the server can sign one. */
export async function getLicenseProof(env: CloudflareEnv): Promise<{ token: string; signature: string } | null> {
	const settings = await getOrCreateLicenseSettings(env);
	if (!settings.licenseProof || !evaluateLicense(settings).active) return null;
	try {
		const proof = JSON.parse(settings.licenseProof) as { token?: unknown; signature?: unknown };
		return typeof proof.token === "string" && typeof proof.signature === "string" ? { token: proof.token, signature: proof.signature } : null;
	} catch {
		return null;
	}
}

/** Before the database update a key cannot be saved. Find that out before the store has changed anything. */
async function requireKeyColumn(env: CloudflareEnv): Promise<void> {
	await getDb(env).select({ key: licenseSettings.licenseKeyEncrypted }).from(licenseSettings).limit(1);
}

async function askStore(env: CloudflareEnv, action: PaymugLicenseAction, settings: StoredLicense, licenseKey: string, plan: MailosPlan, instanceUrl: string) {
	return callFourteenLicenseApi(env, action, { licenseKey, plan, instanceId: settings.instanceId, instanceUrl, version: packageJson.version });
}

/** Without a saved key everything still works; only the daily check is missing, and the page asks for the key again. */
async function encryptKey(env: CloudflareEnv, licenseKey: string): Promise<string | null> {
	try {
		return await encryptStoredSecret(env, KEY_PURPOSE, licenseKey);
	} catch (error) {
		console.warn("The license key could not be saved for the daily check", error);
		return null;
	}
}

/** Null when the saved copy is missing or belongs to another server or key; throws when storage cannot be read. */
async function readSavedKey(env: CloudflareEnv, settings: StoredLicense): Promise<string | null> {
	if (!settings.licenseKeyEncrypted) return null;
	const licenseKey = await decryptStoredSecret(env, KEY_PURPOSE, settings.licenseKeyEncrypted);
	// A restored database can hold a key other than the one the rest of the row describes.
	return licenseKey && (await hashLicenseKey(licenseKey)) === settings.licenseKeyHash ? licenseKey : null;
}

function paidPlan(plan: StoredLicense["plan"]): MailosPlan | null {
	return plan === "pro" || plan === "team" ? plan : null;
}

/** The columns a verified store reply sets. An ended plan keeps state "active": its end date decides (see evaluateLicense). */
function replyValues(result: PaymugLicenseResponse, now: Date) {
	const state = result.state === "expired" && result.proof ? "active" as const : result.state;
	return {
		state,
		...(result.proof ? { licenseProof: result.proof } : {}),
		...(result.valid && result.seatLimit !== undefined ? { seatLimit: result.seatLimit } : {}),
		validatedAt: now,
		updatedAt: now,
	};
}

/**
 * Activates a key, whatever state the current license is in. `hint` is only tried first: the store knows which
 * plan a key is for, so the admin does not have to. Nothing changes here unless the store accepts the key.
 */
export async function activateLicense(env: CloudflareEnv, licenseKey: string, instanceUrl: string, hint?: MailosPlan): Promise<LicenseStatus> {
	await requireKeyColumn(env);
	const settings = await getOrCreateLicenseSettings(env);
	const first = hint ?? paidPlan(settings.plan) ?? "pro";
	let plan: MailosPlan = first;
	let result: PaymugLicenseResponse;
	try {
		result = await askStore(env, "activate", settings, licenseKey, plan, instanceUrl);
	} catch (error) {
		if (!(error instanceof LicenseRefusedError) || error.code !== "not_found") throw error;
		plan = first === "pro" ? "team" : "pro";
		result = await askStore(env, "activate", settings, licenseKey, plan, instanceUrl);
	}
	if (!result.valid) {
		throw new Error(result.state === "expired" ? "This license has expired. Renew it on 14technologies.com" : "This license is not valid for this installation");
	}

	const now = new Date();
	const licenseKeyHash = await hashLicenseKey(licenseKey);
	const savedKey = settings.licenseKeyHash === licenseKeyHash ? null : await readSavedKey(env, settings).catch(() => null);
	// The store reads a key in any letter case, so the same key typed differently must not be released below.
	const previousKey = savedKey?.toUpperCase() === licenseKey.toUpperCase() ? null : savedKey;
	await getDb(env)
		.update(licenseSettings)
		.set({
			...replyValues(result, now),
			licenseKeyHash,
			licenseKeyEncrypted: await encryptKey(env, licenseKey) ?? (settings.licenseKeyHash === licenseKeyHash ? settings.licenseKeyEncrypted : null),
			instanceUrl,
			plan,
			features: "[]",
			activatedAt: now,
		})
		.where(eq(licenseSettings.id, LICENSE_SETTINGS_ID));

	// The replaced key is free to use elsewhere. If the store cannot be told now, the customer can still free it there.
	const previousPlan = paidPlan(settings.plan);
	if (previousKey && previousPlan && settings.instanceUrl) {
		await askStore(env, "deactivate", settings, previousKey, previousPlan, settings.instanceUrl)
			.catch((error) => console.warn("The replaced license key could not be released", error));
	}
	return getLicenseStatus(env);
}

/**
 * Asks the store about the license now. With no key the saved one is used; a different key (a new or upgraded
 * license) replaces the current one.
 */
export async function validateLicense(env: CloudflareEnv, enteredKey: string, instanceUrl: string): Promise<LicenseStatus> {
	await requireKeyColumn(env);
	const settings = await getOrCreateLicenseSettings(env);
	const licenseKey = enteredKey || await readSavedKey(env, settings);
	if (!licenseKey) throw new Error("Enter your license key");
	const plan = paidPlan(settings.plan);
	const licenseKeyHash = await hashLicenseKey(licenseKey);
	if (!plan || settings.licenseKeyHash !== licenseKeyHash) return activateLicense(env, licenseKey, instanceUrl);

	let result: PaymugLicenseResponse;
	try {
		result = await askStore(env, "validate", settings, licenseKey, plan, settings.instanceUrl ?? instanceUrl);
	} catch (error) {
		// Freed on the store's side, or sold as another plan now: activating the same key settles both.
		if (error instanceof LicenseRefusedError && (error.code === "not_activated" || error.code === "not_found")) {
			return activateLicense(env, licenseKey, settings.instanceUrl ?? instanceUrl);
		}
		throw error;
	}
	if (!result.matches) return activateLicense(env, licenseKey, settings.instanceUrl ?? instanceUrl);

	await getDb(env)
		.update(licenseSettings)
		.set({
			...replyValues(result, new Date()),
			licenseKeyEncrypted: await encryptKey(env, licenseKey) ?? settings.licenseKeyEncrypted,
			...(settings.instanceUrl ? {} : { instanceUrl }),
		})
		.where(eq(licenseSettings.id, LICENSE_SETTINGS_ID));
	if (result.state === "invalid") throw new Error("This license is not valid for this installation");
	return getLicenseStatus(env);
}

/**
 * Removes the license here and frees its key on the store, so it can be used on another address. The key comes
 * from the admin or from the saved copy; without either it is only removed here.
 */
export async function deactivateLicense(env: CloudflareEnv, enteredKey = ""): Promise<LicenseStatus> {
	await requireKeyColumn(env);
	const settings = await getOrCreateLicenseSettings(env);
	const plan = paidPlan(settings.plan);
	if (!plan) throw new Error("There is no license to deactivate");
	// A key given here must be the activated one, so nobody can release someone else's
	// site activation on 14technologies.com through this installation.
	if (enteredKey && settings.licenseKeyHash !== await hashLicenseKey(enteredKey)) throw new Error("This key does not match the activated license");
	const licenseKey = enteredKey || await readSavedKey(env, settings) || "";
	if (!licenseKey && settings.licenseKeyEncrypted) {
		// For example after a restore on another server: the store must hear about it, or the key stays in use.
		throw new Error("The saved key cannot be read on this server. Enter the license key to free it.");
	}
	await askStore(env, "deactivate", settings, licenseKey, plan, settings.instanceUrl ?? "");
	const now = new Date();
	await getDb(env)
		.update(licenseSettings)
		.set({
			licenseKeyHash: null,
			licenseKeyEncrypted: null,
			plan: "community",
			state: "deactivated",
			features: "[]",
			seatLimit: 1,
			licenseProof: null,
			validatedAt: now,
			updatedAt: now,
		})
		.where(eq(licenseSettings.id, LICENSE_SETTINGS_ID));
	return getLicenseStatus(env);
}

/**
 * The daily check (02:00 UTC): a renewal or upgrade made on the store applies by itself. It pauses the plan only
 * when the store itself says so: a signed reply that the license is suspended or ended, or a refusal of the key
 * after its end date. An unreachable, busy or failing store changes nothing.
 */
export async function runLicenseCheck(env: CloudflareEnv, now = new Date()): Promise<void> {
	const db = getDb(env);
	const settings = await readStoredLicense(db);
	const plan = settings && paidPlan(settings.plan);
	if (!settings || !plan || !settings.instanceUrl || settings.state === "deactivated" || settings.state === "inactive") return;
	if (!settings.licenseKeyEncrypted) return;
	const licenseKey = await readSavedKey(env, settings);
	if (!licenseKey || !settings.licenseKeyHash) {
		// An unreadable copy can never be checked, so forget it: the page then asks the admin for the key again.
		await db.update(licenseSettings).set({ licenseKeyEncrypted: null }).where(eq(licenseSettings.id, LICENSE_SETTINGS_ID));
		return;
	}

	let values: Partial<typeof licenseSettings.$inferInsert>;
	try {
		const result = await askStore(env, "validate", settings, licenseKey, plan, settings.instanceUrl);
		if (!result.matches) return;
		values = replyValues(result, now);
	} catch (error) {
		const { pausesAt } = evaluateLicense(settings, now.getTime());
		if (!(error instanceof LicenseRefusedError) || !error.code || !pausesAt || now < pausesAt) {
			console.warn(`Daily license check for ${siteFromUrl(settings.instanceUrl)} did not finish`, error instanceof Error ? error.message : error);
			return;
		}
		values = { state: "expired", updatedAt: now };
	}
	// Only the license that was checked may change: the admin can enter another key meanwhile.
	await db.update(licenseSettings).set(values).where(and(eq(licenseSettings.id, LICENSE_SETTINGS_ID), eq(licenseSettings.licenseKeyHash, settings.licenseKeyHash)));
}
