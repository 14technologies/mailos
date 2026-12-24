/** Below the 25 MB the import endpoint takes in one request, form overhead included. */
export const EML_BATCH_BYTES = 20 * 1024 * 1024;
export const EML_BATCH_FILES = 1000;
/** Same limit as for one message of an .mbox file. */
export const EML_MAX_BYTES = 24 * 1024 * 1024;

type PickedFile = { name: string; size: number; type: string };

export type SortedBackupFiles<T> = {
	/** Read in the browser and uploaded in parts, so they can be any size. */
	mbox: T[];
	/** Requests to send, each within the endpoint's limits. */
	emlBatches: T[][];
	/** Single messages over the limit. */
	tooLarge: T[];
	/** Not .eml or .mbox, or empty. */
	unsupported: T[];
};

/** Decides how each file chosen under "Backup file" is imported; every file ends up in exactly one group. */
export function sortBackupFiles<T extends PickedFile>(files: T[]): SortedBackupFiles<T> {
	const sorted: SortedBackupFiles<T> = { mbox: [], emlBatches: [], tooLarge: [], unsupported: [] };
	let batchBytes = 0;
	for (const file of files) {
		if (file.size === 0) sorted.unsupported.push(file);
		else if (/\.mbo?x$/i.test(file.name) || file.type === "application/mbox") sorted.mbox.push(file);
		else if (!/\.eml$/i.test(file.name) && file.type !== "message/rfc822") sorted.unsupported.push(file);
		else if (file.size > EML_MAX_BYTES) sorted.tooLarge.push(file);
		else {
			const batch = sorted.emlBatches.at(-1);
			if (!batch || batch.length >= EML_BATCH_FILES || batchBytes + file.size > EML_BATCH_BYTES) {
				sorted.emlBatches.push([file]);
				batchBytes = file.size;
			} else {
				batch.push(file);
				batchBytes += file.size;
			}
		}
	}
	return sorted;
}

/** The names of a few files for a message, for example "a.pst, b.zip +3". */
export function listFileNames(files: { name: string }[], shown = 3): string {
	const names = files.slice(0, shown).map((file) => file.name).join(", ");
	return files.length > shown ? `${names} +${files.length - shown}` : names;
}
