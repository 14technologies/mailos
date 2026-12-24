import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { getPlanUsage } from "@/lib/licenses/seats";
import { getLicenseStatus } from "@/lib/licenses/service";
import { getLicenseErrorResponse, requireLicenseAdmin } from "./utils";

export async function GET(request: Request) {
	const env = getEnv();
	const forbidden = await requireLicenseAdmin(env, request);
	if (forbidden) return forbidden;

	try {
		const [license, usage] = await Promise.all([getLicenseStatus(env), getPlanUsage(env)]);
		return NextResponse.json({ license, usage }, {
			headers: { "Cache-Control": "no-store" },
		});
	} catch (error) {
		return getLicenseErrorResponse(error);
	}
}
