import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/auth";
import { canManageDomains } from "@/lib/auth/admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getEnv } from "@/lib/cloudflare";
import { BIMI_CERT_MAX_BYTES, BIMI_MAX_UPLOAD_BYTES, isBimiCertificate, prepareBimiSvg } from "@/lib/domains/bimi";
import {
	deleteSenderLogo,
	deleteSenderLogoCertificate,
	enforceDmarcPolicy,
	getSenderLogoStatus,
	publishBimiRecord,
	removeBimiRecord,
	saveSenderLogo,
	saveSenderLogoCertificate,
	SenderLogoManualDnsError,
} from "@/lib/domains/sender-logo";
import { getDomainForUser } from "@/lib/domains/service";
import type { DomainRow } from "@/lib/domains/types";

type Params = { params: Promise<{ id: string }> };

async function authorize(request: Request, params: Params["params"], mutation: boolean) {
	const { id } = await params;
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return { error: auth.error };
	if (!canManageDomains(auth.user)) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
	if (mutation && !hasValidSessionMutationOrigin(request)) return { error: NextResponse.json({ error: "Invalid origin" }, { status: 403 }) };
	const domain = await getDomainForUser(env, auth.user.id, id);
	if (!domain) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
	return { env, domain: domain as DomainRow, origin: new URL(request.url).origin };
}

/** Publishes the record when MailOS manages the DNS and the app is on HTTPS; otherwise the page shows it to copy. */
async function publishIfPossible(env: CloudflareEnv, domain: DomainRow, origin: string) {
	if (!origin.startsWith("https://")) return;
	try {
		await publishBimiRecord(env, domain, origin);
	} catch (error) {
		if (!(error instanceof SenderLogoManualDnsError)) throw error;
	}
}

export async function GET(request: Request, { params }: Params) {
	const ctx = await authorize(request, params, false);
	if ("error" in ctx) return ctx.error;
	return NextResponse.json(await getSenderLogoStatus(ctx.env, ctx.domain, ctx.origin));
}

/** Uploads the logo (`logo`, an SVG) or the mark certificate (`certificate`, a PEM file). */
export async function POST(request: Request, { params }: Params) {
	const ctx = await authorize(request, params, true);
	if ("error" in ctx) return ctx.error;
	const form = await request.formData().catch(() => null);
	const logo = form?.get("logo");
	const certificate = form?.get("certificate");

	if (logo && typeof logo !== "string") {
		if (logo.size > BIMI_MAX_UPLOAD_BYTES) return NextResponse.json({ error: "The logo file is too large", code: "tooLarge" }, { status: 400 });
		const name = String(form?.get("name") ?? "").trim().slice(0, 100) || ctx.domain.hostname;
		const result = prepareBimiSvg(await logo.text(), name);
		if (!result.ok) return NextResponse.json({ error: "This logo can't be used as a sender logo", code: result.error, detail: result.detail }, { status: 400 });
		await saveSenderLogo(ctx.env, ctx.domain.id, result.svg);
		await publishIfPossible(ctx.env, ctx.domain, ctx.origin);
		return NextResponse.json(await getSenderLogoStatus(ctx.env, ctx.domain, ctx.origin));
	}

	if (certificate && typeof certificate !== "string") {
		if (certificate.size > BIMI_CERT_MAX_BYTES) return NextResponse.json({ error: "The certificate file is too large", code: "certificate" }, { status: 400 });
		const pem = await certificate.text();
		if (!isBimiCertificate(pem)) return NextResponse.json({ error: "Upload the certificate as a PEM file", code: "certificate" }, { status: 400 });
		await saveSenderLogoCertificate(ctx.env, ctx.domain.id, pem);
		await publishIfPossible(ctx.env, ctx.domain, ctx.origin);
		return NextResponse.json(await getSenderLogoStatus(ctx.env, ctx.domain, ctx.origin));
	}

	return NextResponse.json({ error: "Choose a file to upload" }, { status: 400 });
}

/** `publish` writes the BIMI record; `enforceDmarc` raises DMARC to quarantine. */
export async function PUT(request: Request, { params }: Params) {
	const ctx = await authorize(request, params, true);
	if ("error" in ctx) return ctx.error;
	const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
	try {
		if (body?.action === "publish") {
			if (!ctx.origin.startsWith("https://")) return NextResponse.json({ error: "Open MailOS over HTTPS to publish the sender logo", code: "https" }, { status: 400 });
			await publishBimiRecord(ctx.env, ctx.domain, ctx.origin);
		} else if (body?.action === "enforceDmarc") {
			await enforceDmarcPolicy(ctx.env, ctx.domain);
		} else {
			return NextResponse.json({ error: "Unknown action" }, { status: 400 });
		}
	} catch (error) {
		if (error instanceof SenderLogoManualDnsError) return NextResponse.json({ error: error.message, code: "manualDns" }, { status: 409 });
		throw error;
	}
	return NextResponse.json(await getSenderLogoStatus(ctx.env, ctx.domain, ctx.origin));
}

/** Removes the logo (with its certificate and BIMI record), or only the certificate. */
export async function DELETE(request: Request, { params }: Params) {
	const ctx = await authorize(request, params, true);
	if ("error" in ctx) return ctx.error;
	const part = new URL(request.url).searchParams.get("part");
	if (part === "certificate") {
		await deleteSenderLogoCertificate(ctx.env, ctx.domain.id);
		await publishIfPossible(ctx.env, ctx.domain, ctx.origin);
	} else {
		await removeBimiRecord(ctx.env, ctx.domain);
		await deleteSenderLogo(ctx.env, ctx.domain.id);
	}
	return NextResponse.json(await getSenderLogoStatus(ctx.env, ctx.domain, ctx.origin));
}
