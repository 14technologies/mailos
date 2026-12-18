import { eq } from "drizzle-orm";
import packageJson from "../../../package.json";
import { getDb } from "@/db";
import { licenseSettings } from "@/db/schema";
import { callFourteenLicenseApi } from "./fourteen";
import type { LicenseEntitlements, LicensePlan, LicenseStatus, PaymugLicenseAction } from "./types";
import { hashLicenseKey, normalizeLicensePlan, parseFeatures } from "./utils";

const LICENSE_SETTINGS_ID = "default";

async function getOrCreateLicenseSettings(env: CloudflareEnv) {
	const db = getDb(env);
	// Read first: the common path is a licensed or already-initialized install,
	// and an upsert on every request is a write on the read path.
	const [existing] = await db
		.select()
		.from(licenseSettings)
		.where(eq(licenseSettings.id, LICENSE_SETTINGS_ID))
		.limit(1);
	if (existing) return existing;

	await db
		.insert(licenseSettings)
		.values({ id: LICENSE_SETTINGS_ID, instanceId: crypto.randomUUID() })
		.onConflictDoNothing({ target: licenseSettings.id });
	const [settings] = await db
		.select()
		.from(licenseSettings)
		.where(eq(licenseSettings.id, LICENSE_SETTINGS_ID))
		.limit(1);
	if (!settings) throw new Error("Unable to initialize license settings");
	return settings;
}

function toLicenseStatus(settings: typeof licenseSettings.$inferSelect): LicenseStatus {
	const active = settings.state === "active" && (settings.plan === "pro" || settings.plan === "team");
	return {
		plan: active ? settings.plan : "community",
		state: settings.state,
		features: parseFeatures(settings.features),
		seatLimit: active && settings.plan === "pro" ? settings.seatLimit : null,
		instanceId: settings.instanceId,
		instanceUrl: settings.instanceUrl,
		active,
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
		return { plan: "community", canCustomizeBranding: false, canManageAccounts: false, canShareMailboxes: false, accountSeatLimit: 0, canForwardEmail: false };
	}
}

/** The license server's signed reply for an active license, or null. Anyone may read it; only the server can sign one. */
export async function getLicenseProof(env: CloudflareEnv): Promise<{ token: string; signature: string } | null> {
	const settings = await getOrCreateLicenseSettings(env);
	if (settings.state !== "active" || !settings.licenseProof) return null;
	try {
		const proof = JSON.parse(settings.licenseProof) as { token?: unknown; signature?: unknown };
		return typeof proof.token === "string" && typeof proof.signature === "string" ? { token: proof.token, signature: proof.signature } : null;
	} catch {
		return null;
	}
}

async function updateLicenseFromStore(
	env: CloudflareEnv,
	action: PaymugLicenseAction,
	licenseKey: string,
	instanceUrl: string,
	requestedPlan?: Exclude<LicensePlan, "community">,
): Promise<LicenseStatus> {
	const settings = await getOrCreateLicenseSettings(env);
	const licenseKeyHash = licenseKey ? await hashLicenseKey(licenseKey) : null;
	if (action === "validate" && (!licenseKeyHash || settings.licenseKeyHash !== licenseKeyHash)) {
		throw new Error("This key does not match the activated license");
	}


	const expectedPlan = action === "activate"
		? requestedPlan
		: settings.plan === "pro" || settings.plan === "team"
			? settings.plan
			: null;
	if (!expectedPlan) throw new Error("Choose the license product to activate");

	// A key given on deactivation must be the activated one, so nobody can release
	// someone else's site activation on 14technologies.com through this installation.
	const deactivationKey = action === "deactivate" && licenseKeyHash && settings.licenseKeyHash === licenseKeyHash ? licenseKey : "";
	const result = await callFourteenLicenseApi(env, action, {
		licenseKey: action === "deactivate" ? deactivationKey : licenseKey,
		plan: expectedPlan,
		instanceId: settings.instanceId,
		instanceUrl: action === "activate" ? instanceUrl : settings.instanceUrl ?? instanceUrl,
		version: packageJson.version,
	});
	const now = new Date();
	const db = getDb(env);

	if (action === "deactivate") {
		if (result.state !== "deactivated") throw new Error("14technologies.com did not confirm deactivation");
		await db
			.update(licenseSettings)
			.set({
				licenseKeyHash: null,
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

	const responsePlan = normalizeLicensePlan(result.productId, result.plan);
	const plan = expectedPlan;
	const responseDoesNotMatch = (!!result.productId && responsePlan === null)
		|| (!!result.productId && responsePlan !== expectedPlan);
	if (!result.valid || result.state !== "active" || responseDoesNotMatch) {
		if (action === "validate") {
			await db
				.update(licenseSettings)
				.set({ state: result.state === "active" ? "invalid" : result.state, validatedAt: now, updatedAt: now })
				.where(eq(licenseSettings.id, LICENSE_SETTINGS_ID));
		}
		throw new Error(result.state === "expired" ? "This license has expired" : "This license is not valid for this installation");
	}

	await db
		.update(licenseSettings)
		.set({
			licenseKeyHash: licenseKeyHash ?? settings.licenseKeyHash,
			instanceUrl: action === "activate" ? instanceUrl : settings.instanceUrl,
			instanceId: result.instanceId ?? settings.instanceId,
			plan,
			state: "active",
			features: JSON.stringify(result.features ?? []),
			seatLimit: result.seatLimit === undefined ? settings.seatLimit : result.seatLimit,
			licenseProof: result.proof ?? settings.licenseProof,
			activatedAt: action === "activate" ? now : settings.activatedAt,
			validatedAt: now,
			updatedAt: now,
		})
		.where(eq(licenseSettings.id, LICENSE_SETTINGS_ID));

	return getLicenseStatus(env);
}

export function activateLicense(
	env: CloudflareEnv,
	licenseKey: string,
	instanceUrl: string,
	plan: Exclude<LicensePlan, "community">,
) {
	return updateLicenseFromStore(env, "activate", licenseKey, instanceUrl, plan);
}

export function validateLicense(env: CloudflareEnv, licenseKey: string, instanceUrl: string) {
	return updateLicenseFromStore(env, "validate", licenseKey, instanceUrl);
}

export function deactivateLicense(env: CloudflareEnv, licenseKey = "") {
	return updateLicenseFromStore(env, "deactivate", licenseKey, "");
}
