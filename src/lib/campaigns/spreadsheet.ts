/**
 * Reads the first sheet of a CSV or XLSX file into rows of named columns. Runs in the browser (and in Node 18+
 * for tests): XLSX files are unzipped with the built-in DecompressionStream, so no extra library is needed.
 */

export type SheetData = { columns: string[]; rows: Record<string, string>[] };

export const MAX_SHEET_ROWS = 10_000;

/** RFC 4180 CSV, plus semicolon or tab separated files (the separator is detected from the header line). */
export function parseCsv(input: string): string[][] {
	const text = input.replace(/^﻿/, "");
	const firstLine = text.slice(0, text.search(/\r?\n|$/));
	const counts = [",", ";", "\t"].map((sep) => [sep, firstLine.split(sep).length] as const);
	const separator = counts.sort((a, b) => b[1] - a[1])[0][0];
	const rows: string[][] = [];
	let row: string[] = [];
	let field = "";
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (quoted) {
			if (ch === "\"") {
				if (text[i + 1] === "\"") { field += "\""; i++; }
				else quoted = false;
			} else field += ch;
			continue;
		}
		if (ch === "\"" && field === "") quoted = true;
		else if (ch === separator) { row.push(field); field = ""; }
		else if (ch === "\n" || ch === "\r") {
			if (ch === "\r" && text[i + 1] === "\n") i++;
			row.push(field); rows.push(row); row = []; field = "";
		} else field += ch;
	}
	if (field !== "" || row.length) { row.push(field); rows.push(row); }
	return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

/** Turns a grid whose first row is the header into named rows; blank or repeated headers get a numbered name. */
export function gridToSheet(grid: string[][]): SheetData {
	if (!grid.length) return { columns: [], rows: [] };
	const width = Math.max(...grid.map((r) => r.length));
	const seen = new Map<string, number>();
	const columns = Array.from({ length: width }, (_, i) => {
		const base = (grid[0][i] ?? "").trim() || `Column ${i + 1}`;
		const n = (seen.get(base) ?? 0) + 1;
		seen.set(base, n);
		return n === 1 ? base : `${base} ${n}`;
	});
	const rows = grid.slice(1, MAX_SHEET_ROWS + 1).map((r) => Object.fromEntries(columns.map((c, i) => [c, (r[i] ?? "").trim()])));
	return { columns, rows };
}

type ZipEntry = { name: string; method: number; compressedSize: number; offset: number };

function readZipEntries(bytes: Uint8Array): ZipEntry[] {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let end = -1;
	for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
		if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
	}
	if (end < 0) throw new Error("not-a-spreadsheet");
	const count = view.getUint16(end + 10, true);
	let pos = view.getUint32(end + 16, true);
	const entries: ZipEntry[] = [];
	const decoder = new TextDecoder();
	for (let i = 0; i < count; i++) {
		if (view.getUint32(pos, true) !== 0x02014b50) throw new Error("not-a-spreadsheet");
		const method = view.getUint16(pos + 10, true);
		const compressedSize = view.getUint32(pos + 20, true);
		const nameLength = view.getUint16(pos + 28, true);
		const extraLength = view.getUint16(pos + 30, true);
		const commentLength = view.getUint16(pos + 32, true);
		const offset = view.getUint32(pos + 42, true);
		entries.push({ name: decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLength)), method, compressedSize, offset });
		pos += 46 + nameLength + extraLength + commentLength;
	}
	return entries;
}

async function readZipText(bytes: Uint8Array, entry: ZipEntry): Promise<string> {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
	const data = bytes.slice(start, start + entry.compressedSize);
	if (entry.method === 0) return new TextDecoder().decode(data);
	if (entry.method !== 8) throw new Error("not-a-spreadsheet");
	const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
	return new TextDecoder().decode(await new Response(stream).arrayBuffer());
}

function decodeXml(value: string): string {
	return value
		.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'")
		.replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
		.replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Number(dec)))
		.replace(/&amp;/g, "&");
}

/** Text of every <t> inside a shared string or inline string (rich text has several runs). */
function runsText(xml: string): string {
	return [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)].map((m) => decodeXml(m[1] ?? "")).join("");
}

function columnIndex(ref: string): number {
	const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
	let n = 0;
	for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
	return n - 1;
}

/** Excel stores dates as day numbers; cells with a date format are shown as YYYY-MM-DD. */
function excelDate(serial: number): string {
	const ms = Math.round((serial - 25569) * 86_400_000);
	return new Date(ms).toISOString().slice(0, 10);
}

export async function parseXlsx(buffer: ArrayBuffer): Promise<string[][]> {
	const bytes = new Uint8Array(buffer);
	const entries = readZipEntries(bytes);
	const find = (name: string) => entries.find((e) => e.name.toLowerCase() === name.toLowerCase());
	// The first sheet in the workbook's order, through the workbook relationships.
	let sheetPath = "xl/worksheets/sheet1.xml";
	const workbook = find("xl/workbook.xml");
	const rels = find("xl/_rels/workbook.xml.rels");
	if (workbook && rels) {
		const firstSheet = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(await readZipText(bytes, workbook))?.[1];
		const relsXml = await readZipText(bytes, rels);
		const target = firstSheet ? new RegExp(`<Relationship\\b[^>]*Id="${firstSheet}"[^>]*Target="([^"]+)"|<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${firstSheet}"`).exec(relsXml) : null;
		const path = target?.[1] ?? target?.[2];
		if (path) sheetPath = path.startsWith("/") ? path.slice(1) : `xl/${path.replace(/^\.\//, "")}`;
	}
	const sheet = find(sheetPath) ?? entries.find((e) => /^xl\/worksheets\/[^/]+\.xml$/i.test(e.name));
	if (!sheet) throw new Error("not-a-spreadsheet");
	const sharedEntry = find("xl/sharedStrings.xml");
	const shared = sharedEntry ? [...(await readZipText(bytes, sharedEntry)).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => runsText(m[1])) : [];
	// Number formats that are dates, so date cells do not show as day numbers.
	const stylesEntry = find("xl/styles.xml");
	const dateStyles = new Set<number>();
	if (stylesEntry) {
		const styles = await readZipText(bytes, stylesEntry);
		const customDates = new Set([...styles.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)].filter((m) => /[dy]/i.test(m[2].replace(/"[^"]*"|\[[^\]]*\]/g, ""))).map((m) => Number(m[1])));
		const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "";
		[...xfs.matchAll(/<xf\b[^>]*?numFmtId="(\d+)"/g)].forEach((m, index) => {
			const id = Number(m[1]);
			if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || customDates.has(id)) dateStyles.add(index);
		});
	}
	const xml = await readZipText(bytes, sheet);
	const grid: string[][] = [];
	for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
		const row: string[] = [];
		for (const cell of rowMatch[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
			const attrs = cell[1];
			const body = cell[2] ?? "";
			const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
			const index = ref ? columnIndex(ref) : row.length;
			const type = /\bt="(\w+)"/.exec(attrs)?.[1];
			const style = Number(/\bs="(\d+)"/.exec(attrs)?.[1] ?? -1);
			const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
			let value = "";
			if (type === "s") value = shared[Number(raw)] ?? "";
			else if (type === "inlineStr") value = runsText(body);
			else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
			else if (raw !== undefined) {
				const decoded = decodeXml(raw);
				value = type !== "str" && dateStyles.has(style) && /^\d+(\.\d+)?$/.test(decoded) ? excelDate(Number(decoded)) : decoded;
			}
			while (row.length < index) row.push("");
			row[index] = value;
		}
		grid.push(row);
		if (grid.length > MAX_SHEET_ROWS + 1) break;
	}
	return grid.filter((r) => r.some((cell) => (cell ?? "").trim() !== ""));
}

/** The sample list offered as a download on the new-campaign page. Example addresses use reserved domains. */
export const TEMPLATE_GRID: string[][] = [
	["Email", "First name", "Company", "City"],
	["ali.khan@example.com", "Ali", "Acme Traders", "Lahore"],
	["sara@example.org", "Sara", "", "Dubai"],
];

function csvCell(value: string): string {
	return /[",\r\n;]/.test(value) ? `"${value.replace(/"/g, "\"\"")}"` : value;
}

/** CSV text with a byte-order mark, so Excel opens non-English characters correctly. */
export function gridToCsv(grid: string[][]): string {
	return `﻿${grid.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/** A ZIP archive of uncompressed (stored) files: enough for a small XLSX workbook. */
function storedZip(files: [string, string][]): Uint8Array<ArrayBuffer> {
	const encoder = new TextEncoder();
	const local: Uint8Array[] = [];
	const central: Uint8Array[] = [];
	let offset = 0;
	for (const [name, text] of files) {
		const nameBytes = encoder.encode(name);
		const data = encoder.encode(text);
		const crc = crc32(data);
		const header = new Uint8Array(30 + nameBytes.length);
		const h = new DataView(header.buffer);
		h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true);
		h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
		h.setUint16(26, nameBytes.length, true);
		header.set(nameBytes, 30);
		const entry = new Uint8Array(46 + nameBytes.length);
		const e = new DataView(entry.buffer);
		e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true);
		e.setUint32(16, crc, true); e.setUint32(20, data.length, true); e.setUint32(24, data.length, true);
		e.setUint16(28, nameBytes.length, true); e.setUint32(42, offset, true);
		entry.set(nameBytes, 46);
		local.push(header, data);
		central.push(entry);
		offset += header.length + data.length;
	}
	const centralSize = central.reduce((sum, part) => sum + part.length, 0);
	const end = new Uint8Array(22);
	const d = new DataView(end.buffer);
	d.setUint32(0, 0x06054b50, true); d.setUint16(8, files.length, true); d.setUint16(10, files.length, true);
	d.setUint32(12, centralSize, true); d.setUint32(16, offset, true);
	const parts = [...local, ...central, end];
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let pos = 0;
	for (const part of parts) { out.set(part, pos); pos += part.length; }
	return out;
}

function xmlText(value: string): string {
	// Control characters are not allowed in XML; Excel refuses a file that has one.
	// eslint-disable-next-line no-control-regex
	return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function columnName(index: number): string {
	let name = "";
	for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
	return name;
}

/** A one-sheet .xlsx workbook with text cells and a bold header row. */
export function gridToXlsx(grid: string[][], sheetName = "Contacts"): Uint8Array<ArrayBuffer> {
	const rows = grid.map((row, r) => `<row r="${r + 1}">${row.map((cell, c) => `<c r="${columnName(c)}${r + 1}" t="inlineStr"${r === 0 ? " s=\"1\"" : ""}><is><t xml:space="preserve">${xmlText(cell)}</t></is></c>`).join("")}</row>`).join("");
	const widths = (grid[0] ?? []).map((_, c) => `<col min="${c + 1}" max="${c + 1}" width="${Math.min(60, grid.reduce((width, row) => Math.max(width, (row[c] ?? "").length + 2), 12))}" customWidth="1"/>`).join("");
	return storedZip([
		["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
		["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
		["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlText(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
		["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
		["xl/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
		["xl/worksheets/sheet1.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${widths}</cols><sheetData>${rows}</sheetData></worksheet>`],
	]);
}

/** Reads an uploaded .csv, .tsv, .txt or .xlsx file. Old .xls files are not supported: save them as .xlsx or CSV. */
export async function readSpreadsheet(file: { name: string; arrayBuffer(): Promise<ArrayBuffer> }): Promise<SheetData> {
	const name = file.name.toLowerCase();
	const buffer = await file.arrayBuffer();
	const bytes = new Uint8Array(buffer.slice(0, 4));
	const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
	if (name.endsWith(".xls") && !isZip) throw new Error("old-excel");
	if (isZip || name.endsWith(".xlsx")) return gridToSheet(await parseXlsx(buffer));
	return gridToSheet(parseCsv(new TextDecoder().decode(buffer)));
}
