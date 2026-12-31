import { Buffer } from "node:buffer";

/** Encode bytes with the runtime's native codec, without expanding them into a JS number array
 * or allocating an intermediate binary string. Supported by Node and Workers' nodejs_compat. */
export function base64FromBuffer(buffer: ArrayBuffer): string {
	return Buffer.from(buffer).toString("base64");
}
