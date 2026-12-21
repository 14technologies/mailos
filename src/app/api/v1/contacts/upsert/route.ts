import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { getEnv } from "@/lib/cloudflare";
import { upsertSavedContact } from "@/lib/contacts/book";
import { parseContactUpsert } from "@/lib/contacts/book-utils";
import { authorizeWebsiteRequest, MAX_CONTACT_BODY_BYTES } from "@/lib/contacts/website-api";

/**
 * Saves a website customer or lead in the address book of the admin who created the key.
 * Safe to retry; see "Website contacts" in docs/api.md.
 */
export async function POST(request: Request) {
	const env = getEnv();
	const access = await authorizeWebsiteRequest(env, request);
	if (access.error) return access.error;
	const text = await request.text();
	if (text.length > MAX_CONTACT_BODY_BYTES) return NextResponse.json({ error: "The request is too large" }, { status: 422 });
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		return NextResponse.json({ error: "Send a JSON object" }, { status: 422 });
	}
	const parsed = parseContactUpsert(body);
	if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 422 });
	return NextResponse.json(await upsertSavedContact(getDb(env), access.auth.userId, parsed.value));
}
