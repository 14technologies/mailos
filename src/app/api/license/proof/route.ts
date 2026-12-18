import { getEnv } from "@/lib/cloudflare";
import { getLicenseProof } from "@/lib/licenses/service";

/**
 * The 14technologies.com license server's signed reply for this install, so the 14 Technologies AI connector
 * (mcp.14technologies.com) can check that a MailOS address has an active license. It holds no secrets: the
 * reply is signed with a key only the license server has, and names the site it was issued for.
 */
export async function GET() {
	try {
		const proof = await getLicenseProof(getEnv());
		if (!proof) return Response.json({ error: "no_active_license" }, { status: 404, headers: { "Cache-Control": "no-store" } });
		return Response.json(proof, { headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
	} catch {
		return Response.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
	}
}
