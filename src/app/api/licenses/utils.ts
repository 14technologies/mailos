import { NextResponse } from "next/server";
import { z } from "zod";
import { assertPrimaryAdmin } from "@/lib/auth/admin";
import { requireUser } from "@/lib/auth/cookies";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import type { LicenseKeyRequest } from "./types";

const licenseKeySchema = z.object({
	licenseKey: z.string().trim().min(1).max(500),
	plan: z.enum(["pro", "team"]).optional(),
});

const optionalLicenseKeySchema = z.object({ licenseKey: z.string().trim().max(500).default("") });

export async function requireLicenseAdmin(env: CloudflareEnv, request: Request): Promise<NextResponse | null> {
	try {
		assertPrimaryAdmin(await requireUser(env, request));
	} catch {
		return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	}
	if (request.method !== "GET" && !hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	return null;
}

export async function parseLicenseKeyRequest(request: Request): Promise<LicenseKeyRequest> {
	return licenseKeySchema.parse(await request.json());
}

/** For checking and deactivating, where an empty key means "the saved one". */
export async function parseOptionalLicenseKey(request: Request): Promise<string> {
	return optionalLicenseKeySchema.parse(await request.json().catch(() => ({}))).licenseKey;
}

export function getLicenseInstanceUrl(request: Request): string {
	return new URL(request.url).origin;
}

export function getLicenseErrorResponse(error: unknown): NextResponse {
	if (error instanceof z.ZodError) {
		return NextResponse.json({ error: "Enter a valid license key" }, { status: 400 });
	}
	const message = error instanceof Error ? error.message : "License request failed";
	const migrationMissing = /no such (table|column)|license_settings/i.test(message);
	return NextResponse.json(
		{ error: migrationMissing ? "Apply the latest database migration before activating a license" : message },
		{ status: migrationMissing ? 503 : 400 },
	);
}
