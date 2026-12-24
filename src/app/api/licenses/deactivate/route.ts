import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { deactivateLicense } from "@/lib/licenses/service";
import { getLicenseErrorResponse, parseOptionalLicenseKey, requireLicenseAdmin } from "../utils";

export async function POST(request: Request) {
	const env = getEnv();
	const forbidden = await requireLicenseAdmin(env, request);
	if (forbidden) return forbidden;

	try {
		// The store needs the key to free it for another address; with no key here and none saved,
		// the license is only removed from this server and can be freed under My Account on 14technologies.com.
		const license = await deactivateLicense(env, await parseOptionalLicenseKey(request));
		return NextResponse.json({ license });
	} catch (error) {
		return getLicenseErrorResponse(error);
	}
}
