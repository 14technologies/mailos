/** Call only after session authentication. Bearer tokens are not sent automatically by browsers. */
export function hasValidSessionMutationOrigin(request: Request): boolean {
	if (request.headers.get("Authorization")?.startsWith("Bearer ")) return true;
	const fetchSite = request.headers.get("Sec-Fetch-Site");
	if (fetchSite === "same-origin") return true;
	if (fetchSite === "cross-site" || fetchSite === "same-site") return false;
	const origin = request.headers.get("Origin");
	return origin !== null && isOwnOrigin(request, origin);
}

/**
 * A self-hosted server sees its own listening address (http://0.0.0.0:3000) in `request.url`, so the address
 * the person uses comes from APP_URL or the host headers. A page on another site cannot choose either header.
 */
function isOwnOrigin(request: Request, origin: string): boolean {
	const url = new URL(request.url);
	if (origin === url.origin) return true;
	if (!URL.canParse(origin)) return false;
	const { protocol } = new URL(origin);
	if (protocol !== "https:" && (protocol !== "http:" || url.protocol === "https:")) return false;
	const appUrl = process.env.APP_URL;
	if (appUrl && URL.canParse(appUrl) && new URL(appUrl).origin === origin) return true;
	const host = (request.headers.get("x-forwarded-host")?.split(",")[0] ?? request.headers.get("Host") ?? "").trim();
	return !!host && URL.canParse(`${protocol}//${host}`) && new URL(`${protocol}//${host}`).origin === origin;
}
