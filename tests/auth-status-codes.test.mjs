import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Route handlers call requireUser/assertAdmin and let the error escape; the router turns the digest into a status.
// A plain Error would surface as 500, which apps read as "server down" instead of "sign in again".
const cookies = readFileSync(new URL("../src/lib/auth/cookies.ts", import.meta.url), "utf8");
const admin = readFileSync(new URL("../src/lib/auth/admin.ts", import.meta.url), "utf8");

test("requireUser throws an error the router answers with 401", () => {
	assert.match(cookies, /digest: "NEXT_HTTP_ERROR_FALLBACK;401"/);
	assert.match(cookies, /if \(!user\) throw unauthorizedError\(\);/);
	assert.doesNotMatch(cookies, /throw new Error\("Unauthorized"\)/);
});

test("admin checks throw an error the router answers with 403", () => {
	assert.match(admin, /digest: "NEXT_HTTP_ERROR_FALLBACK;403"/);
	assert.doesNotMatch(admin, /throw new Error\("Forbidden"\)/);
	assert.equal(admin.match(/throw forbiddenError\(\);/g)?.length, 2);
});
