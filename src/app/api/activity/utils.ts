import { aliasedTable, desc, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { auditLogs, domains, mailboxes, users } from "@/db/schema";
import { parseListLimit } from "@/lib/api/list-limit";
import { assertPrimaryAdmin } from "@/lib/auth/admin";
import { requireUser } from "@/lib/auth/cookies";
import { getEnv } from "@/lib/cloudflare";

/** What the `show` value of the activity list selects; `all` shows every recorded action. */
export const ACTIVITY_GROUPS = {
	"sign-ins": ["auth.login", "auth.passkey_verified", "auth.device_login", "auth.logout"],
	security: [
		"auth.mfa_verified", "auth.passkey_setup", "auth.passkey_added", "auth.passkey_removed", "auth.passkey_renamed",
		"auth.password_set", "auth.password_removed", "auth.password_reset", "auth.admin_password_reset",
		"auth.recovery_started", "auth.recovery_completed", "auth.admin_recovery_created",
	],
	sent: ["email.send"],
	mail: ["email.read", "email.delete", "email.spam_feedback", "email.unsubscribe_and_trash"],
} as const satisfies Record<string, readonly string[]>;

function getActivityActions(show: string | null): readonly string[] | null {
	if (show === "all") return null;
	return show && Object.hasOwn(ACTIVITY_GROUPS, show) ? ACTIVITY_GROUPS[show as keyof typeof ACTIVITY_GROUPS] : ACTIVITY_GROUPS["sign-ins"];
}

/** The recorded actions the request asks for, newest first, or the response that refuses it. */
export async function loadActivity(request: Request) {
	const env = getEnv();
	const admin = await requireUser(env, request);
	try {
		assertPrimaryAdmin(admin);
	} catch {
		return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) } as const;
	}

	const url = new URL(request.url);
	const actions = getActivityActions(url.searchParams.get("show"));
	const targetUsers = aliasedTable(users, "target_users");
	const rows = await getDb(env)
		.select({
			id: auditLogs.id,
			action: auditLogs.action,
			metadata: auditLogs.metadata,
			createdAt: auditLogs.createdAt,
			actorEmail: users.email,
			targetEmail: targetUsers.email,
			mailboxLocalPart: mailboxes.localPart,
			mailboxHostname: domains.hostname,
		})
		.from(auditLogs)
		.leftJoin(users, eq(users.id, auditLogs.actorUserId))
		.leftJoin(targetUsers, eq(targetUsers.id, auditLogs.targetUserId))
		.leftJoin(mailboxes, eq(mailboxes.id, auditLogs.mailboxId))
		.leftJoin(domains, eq(domains.id, mailboxes.domainId))
		.where(actions ? inArray(auditLogs.action, [...actions]) : undefined)
		.orderBy(desc(auditLogs.createdAt))
		.limit(parseListLimit(url.searchParams.get("limit"), 100, 200));
	return { rows, error: null } as const;
}
