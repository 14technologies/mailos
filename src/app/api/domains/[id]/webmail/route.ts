import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { requireSessionUser } from "@/lib/api/auth";
import { canManageDomains } from "@/lib/auth/admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getDomainForUser } from "@/lib/domains/service";
import { ensureWebmailDomain, getWebmailDomainStatus } from "@/lib/domains/webmail-domain";

type Params = { params: Promise<{ id: string }> };

async function authorize(request: Request, params: Params["params"]) {
	const { id } = await params;
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return { error: auth.error } as const;
	if (!canManageDomains(auth.user)) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) } as const;
	const domain = await getDomainForUser(env, auth.user.id, id);
	if (!domain) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) } as const;
	return { env, domain } as const;
}

/** Whether mail.<domain> serves this MailOS install. */
export async function GET(request: Request, { params }: Params) {
	const access = await authorize(request, params);
	if ("error" in access) return access.error;
	return NextResponse.json(await getWebmailDomainStatus(access.env, access.domain.zoneId, access.domain.hostname));
}

/** Attaches mail.<domain> to this Worker as a Cloudflare Custom Domain. */
export async function POST(request: Request, { params }: Params) {
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const access = await authorize(request, params);
	if ("error" in access) return access.error;
	return NextResponse.json(await ensureWebmailDomain(access.env, access.domain.zoneId, access.domain.hostname));
}
