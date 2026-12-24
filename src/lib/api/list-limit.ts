/** Reads a `limit` query value as a whole number from 1 to `max`; anything that is not a number means `fallback`. */
export function parseListLimit(value: string | null, fallback: number, max: number): number {
	const limit = value?.trim() ? Math.trunc(Number(value)) : Number.NaN;
	return Number.isFinite(limit) ? Math.min(max, Math.max(1, limit)) : fallback;
}
