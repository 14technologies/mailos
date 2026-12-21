import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { requireSessionUser } from "@/lib/api/auth";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getEnv } from "@/lib/cloudflare";
import { ContactBookError, type ContactQuery } from "@/lib/contacts/book";
import { CONTACT_LIMITS, isValidContactEmail, normalizeContactEmail, type ParseResult } from "@/lib/contacts/book-utils";
import type { SavedContactForm } from "@/lib/contacts/book-types";

type BookContext = { db: ReturnType<typeof getDb>; userId: string };

/** Signs in the caller, checks the origin of changes and turns address book errors into JSON responses. */
export async function withContactBook(request: Request, run: (context: BookContext) => Promise<Response>): Promise<Response> {
	const env = getEnv();
	const { user, error } = await requireSessionUser(env, request);
	if (error) return error;
	if (request.method !== "GET" && !hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	try {
		return await run({ db: getDb(env), userId: user.id });
	} catch (cause) {
		if (cause instanceof ContactBookError) return NextResponse.json({ error: cause.message }, { status: cause.status });
		console.error("Contacts request failed", cause);
		return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
	}
}

export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
	const body: unknown = await request.json().catch(() => null);
	if (!body || typeof body !== "object" || Array.isArray(body)) throw new ContactBookError("Invalid request", 400);
	return body as Record<string, unknown>;
}

export function idList(value: unknown, max: number): string[] {
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && !!item).slice(0, max) : [];
}

export function contactQueryFromUrl(request: Request): ContactQuery {
	const params = new URL(request.url).searchParams;
	return {
		search: params.get("search") ?? undefined,
		tagId: params.get("tag") || undefined,
		listId: params.get("list") || undefined,
		scope: params.get("scope") === "all" ? "all" : "saved",
		limit: Number(params.get("limit")) || undefined,
		offset: Number(params.get("offset")) || undefined,
	};
}

export function parseContactForm(body: Record<string, unknown>): ParseResult<SavedContactForm> {
	const text = (field: string, max: number) => (typeof body[field] === "string" ? (body[field] as string).trim().slice(0, max) : "");
	const email = normalizeContactEmail(text("email", 320));
	if (!isValidContactEmail(email)) return { ok: false, error: "Enter a valid email address" };
	return {
		ok: true,
		value: {
			email,
			name: text("name", CONTACT_LIMITS.name),
			phone: text("phone", CONTACT_LIMITS.phone),
			company: text("company", CONTACT_LIMITS.company),
			notes: text("notes", CONTACT_LIMITS.notes),
			origin: text("origin", CONTACT_LIMITS.origin),
			tagIds: idList(body.tagIds, 80),
			listIds: idList(body.listIds, 80),
		},
	};
}
