/**
 * Minimal XLSX sheet/range reader (OOXML) via pure JS ZIP + Node zlib.
 * No system `unzip` binary. Guards: path traversal, zip bomb size caps,
 * no external relationships, no formula exec.
 */
import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

export type XlsxSheetInfo = { name: string; path: string };

export type XlsxSelection = {
  sheet?: string;
  cellRange?: string;
  role?: "requirement" | "test" | "business";
};

export type XlsxParseResult =
  | {
      ok: true;
      sheets: string[];
      sheet: string;
      textPreview: string;
      parseLevel: "structured_selection" | "text_preview";
      selection?: XlsxSelection;
    }
  | { ok: false; error: string };

const MAX_ENTRY_UNCOMPRESSED = 4 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED = 12 * 1024 * 1024;
const SAFE_ENTRY = /^xl\/[A-Za-z0-9._/-]+$/;

type ZipEntry = {
  name: string;
  compression: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
};

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function assertSafeEntry(entry: string): string | null {
  const normalized = entry.replace(/^\/+/, "").replace(/\\/g, "/");
  if (
    normalized.includes("..") ||
    normalized.startsWith("/") ||
    !SAFE_ENTRY.test(normalized)
  ) {
    return null;
  }
  return normalized;
}

function u16(buf: Buffer, offset: number): number {
  return buf.readUInt16LE(offset);
}

function u32(buf: Buffer, offset: number): number {
  return buf.readUInt32LE(offset);
}

/**
 * List central-directory entries from an OOXML zip buffer (no system unzip).
 */
export function listZipEntriesFromBuffer(
  buf: Buffer,
): Array<{ name: string; uncompressed: number }> | { error: string } {
  // Find End of Central Directory (EOCD) signature 0x06054b50
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_535 - 22); i -= 1) {
    if (u32(buf, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { error: "XLSX ZIP EOCD missing (corrupt or not a zip)" };

  const totalEntries = u16(buf, eocd + 10);
  const centralSize = u32(buf, eocd + 12);
  const centralOffset = u32(buf, eocd + 16);
  if (centralOffset + centralSize > buf.length) {
    return { error: "XLSX ZIP central directory truncated" };
  }

  const rows: Array<{ name: string; uncompressed: number }> = [];
  let offset = centralOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (offset + 46 > buf.length || u32(buf, offset) !== 0x02014b50) {
      return { error: "XLSX ZIP central directory corrupt" };
    }
    const compression = u16(buf, offset + 10);
    const compressedSize = u32(buf, offset + 20);
    const uncompressedSize = u32(buf, offset + 24);
    const nameLen = u16(buf, offset + 28);
    const extraLen = u16(buf, offset + 30);
    const commentLen = u16(buf, offset + 32);
    const localHeaderOffset = u32(buf, offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    offset += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    void compression;
    void compressedSize;
    void localHeaderOffset;
    rows.push({ name, uncompressed: uncompressedSize });
  }
  return rows;
}

function readZipEntries(buf: Buffer): ZipEntry[] | { error: string } {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_535 - 22); i -= 1) {
    if (u32(buf, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { error: "XLSX ZIP EOCD missing (corrupt or not a zip)" };
  const totalEntries = u16(buf, eocd + 10);
  const centralOffset = u32(buf, eocd + 16);
  const entries: ZipEntry[] = [];
  let offset = centralOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (offset + 46 > buf.length || u32(buf, offset) !== 0x02014b50) {
      return { error: "XLSX ZIP central directory corrupt" };
    }
    const compression = u16(buf, offset + 10);
    const compressedSize = u32(buf, offset + 20);
    const uncompressedSize = u32(buf, offset + 24);
    const nameLen = u16(buf, offset + 28);
    const extraLen = u16(buf, offset + 30);
    const commentLen = u16(buf, offset + 32);
    const localHeaderOffset = u32(buf, offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    offset += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    entries.push({
      name,
      compression,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
  }
  return entries;
}

function extractZipEntry(buf: Buffer, entry: ZipEntry): string | { error: string } {
  const local = entry.localHeaderOffset;
  if (local + 30 > buf.length || u32(buf, local) !== 0x04034b50) {
    return { error: `Local header missing for ${entry.name}` };
  }
  const nameLen = u16(buf, local + 26);
  const extraLen = u16(buf, local + 28);
  const dataStart = local + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) {
    return { error: `Compressed data truncated for ${entry.name}` };
  }
  if (entry.uncompressedSize > MAX_ENTRY_UNCOMPRESSED) {
    return {
      error: `Zip entry ${entry.name} uncompressed ${entry.uncompressedSize}B exceeds cap`,
    };
  }
  const compressed = buf.subarray(dataStart, dataEnd);
  let raw: Buffer;
  try {
    if (entry.compression === 0) {
      raw = Buffer.from(compressed);
    } else if (entry.compression === 8) {
      raw = inflateRawSync(compressed, { maxOutputLength: MAX_ENTRY_UNCOMPRESSED });
    } else {
      return { error: `Unsupported ZIP compression method ${entry.compression}` };
    }
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? `ZIP inflate failed for ${entry.name}: ${error.message}`.slice(0, 500)
          : `ZIP inflate failed for ${entry.name}`,
    };
  }
  if (raw.byteLength > MAX_ENTRY_UNCOMPRESSED) {
    return { error: `Zip entry ${entry.name} inflated past cap` };
  }
  return raw.toString("utf8");
}

function unzipEntryFromBuffer(buf: Buffer, entryName: string): string | null {
  const safe = assertSafeEntry(entryName);
  if (!safe) return null;
  const entries = readZipEntries(buf);
  if ("error" in entries) return null;
  const found = entries.find((e) => e.name === safe || e.name === entryName);
  if (!found) return null;
  const extracted = extractZipEntry(buf, found);
  if (typeof extracted !== "string") return null;
  return extracted;
}

function listSheets(workbookXml: string): XlsxSheetInfo[] {
  const sheets: XlsxSheetInfo[] = [];
  const re =
    /<sheet\b[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"[^>]*\/>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(workbookXml))) {
    sheets.push({ name: decodeXmlEntities(match[1]!), path: match[2]! });
  }
  return sheets;
}

function mapSheetPaths(relsXml: string): Record<string, string> | { error: string } {
  const map: Record<string, string> = {};
  const re =
    /<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"[^>]*\/>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(relsXml))) {
    const target = match[2]!.trim();
    if (/^https?:\/\//i.test(target) || target.includes("..")) {
      return { error: `External/unsafe relationship target denied: ${target}` };
    }
    const normalized = target.replace(/^\//, "");
    map[match[1]!] = normalized.startsWith("worksheets/")
      ? `xl/${normalized}`
      : normalized.startsWith("xl/")
        ? normalized
        : `xl/${normalized}`;
  }
  return map;
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let match: RegExpExecArray | null;
  while ((match = siRe.exec(xml))) {
    const chunk = match[1]!;
    const texts = [...chunk.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gi)].map((m) =>
      decodeXmlEntities(m[1] ?? ""),
    );
    out.push(texts.join(""));
  }
  return out;
}

function colRowFromRef(ref: string): { col: number; row: number } | null {
  const m = /^([A-Z]+)(\d+)$/i.exec(ref.trim());
  if (!m) return null;
  let col = 0;
  for (const ch of m[1]!.toUpperCase()) {
    col = col * 26 + (ch.charCodeAt(0) - 64);
  }
  return { col, row: Number(m[2]) };
}

function parseRange(range: string | undefined): {
  c1: number;
  r1: number;
  c2: number;
  r2: number;
} | null {
  if (!range?.trim()) return null;
  const [a, b] = range.split(":");
  const start = colRowFromRef(a ?? "");
  const end = colRowFromRef(b ?? a ?? "");
  if (!start || !end) return null;
  return {
    c1: Math.min(start.col, end.col),
    r1: Math.min(start.row, end.row),
    c2: Math.max(start.col, end.col),
    r2: Math.max(start.row, end.row),
  };
}

function extractSheetMatrix(
  sheetXml: string,
  shared: string[],
  range?: string,
): string[][] {
  const bounds = parseRange(range);
  const cells = new Map<string, string>();
  const re = /<c\b([^>]*)>([\s\S]*?)<\/c>/gi;
  let match: RegExpExecArray | null;
  let maxRow = 0;
  let maxCol = 0;
  while ((match = re.exec(sheetXml))) {
    const attrs = match[1] ?? "";
    const inner = match[2] ?? "";
    const ref = /(?:^|\s)r="([A-Z]+\d+)"/i.exec(attrs)?.[1];
    if (!ref) continue;
    const pos = colRowFromRef(ref);
    if (!pos) continue;
    if (
      bounds &&
      (pos.col < bounds.c1 ||
        pos.col > bounds.c2 ||
        pos.row < bounds.r1 ||
        pos.row > bounds.r2)
    ) {
      continue;
    }
    // Skip formula execution — only read cached <v> or inlineStr text.
    const type = /(?:^|\s)t="([^"]*)"/i.exec(attrs)?.[1] ?? "";
    let value = "";
    if (type === "inlineStr") {
      const texts = [...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gi)].map((m) =>
        decodeXmlEntities(m[1] ?? ""),
      );
      value = texts.join("");
    } else {
      const raw = /<v>([\s\S]*?)<\/v>/i.exec(inner)?.[1] ?? "";
      if (type === "s") {
        const idx = Number(raw);
        value = Number.isFinite(idx) ? (shared[idx] ?? "") : "";
      } else {
        // numeric / boolean / cached formula result — treat as plain text, never eval
        value = raw;
      }
    }
    cells.set(`${pos.row}:${pos.col}`, value);
    maxRow = Math.max(maxRow, pos.row);
    maxCol = Math.max(maxCol, pos.col);
  }
  const r1 = bounds?.r1 ?? 1;
  const r2 = bounds?.r2 ?? maxRow;
  const c1 = bounds?.c1 ?? 1;
  const c2 = bounds?.c2 ?? maxCol;
  if (r2 < r1 || c2 < c1) return [];
  const matrix: string[][] = [];
  for (let r = r1; r <= r2; r += 1) {
    const row: string[] = [];
    for (let c = c1; c <= c2; c += 1) {
      row.push(cells.get(`${r}:${c}`) ?? "");
    }
    matrix.push(row);
  }
  return matrix;
}

function parseXlsxBuffer(
  buf: Buffer,
  selection?: XlsxSelection | null,
): XlsxParseResult {
  const listed = listZipEntriesFromBuffer(buf);
  if ("error" in listed) {
    return { ok: false, error: listed.error };
  }
  let total = 0;
  for (const entry of listed) {
    if (entry.name.includes("..") || entry.name.startsWith("/")) {
      return { ok: false, error: `Zip path traversal denied: ${entry.name}` };
    }
    if (entry.uncompressed > MAX_ENTRY_UNCOMPRESSED) {
      return {
        ok: false,
        error: `Zip entry ${entry.name} uncompressed ${entry.uncompressed}B exceeds cap`,
      };
    }
    total += entry.uncompressed;
    if (total > MAX_TOTAL_UNCOMPRESSED) {
      return { ok: false, error: "Zip total uncompressed size exceeds bomb cap" };
    }
  }

  const workbook = unzipEntryFromBuffer(buf, "xl/workbook.xml");
  if (!workbook) {
    return { ok: false, error: "XLSX workbook.xml missing or denied" };
  }
  const rels = unzipEntryFromBuffer(buf, "xl/_rels/workbook.xml.rels") ?? "";
  const sheets = listSheets(workbook);
  if (!sheets.length) {
    return { ok: false, error: "XLSX has no sheets" };
  }
  const pathMap = mapSheetPaths(rels);
  if ("error" in pathMap) {
    return { ok: false, error: pathMap.error };
  }
  const wanted =
    sheets.find((s) => s.name === selection?.sheet) ?? sheets[0]!;
  const sheetPath = pathMap[wanted.path];
  if (!sheetPath) {
    return { ok: false, error: `Sheet path missing for ${wanted.name}` };
  }
  const sheetXml = unzipEntryFromBuffer(buf, sheetPath);
  if (!sheetXml) {
    return { ok: false, error: `Could not read sheet ${wanted.name}` };
  }
  const sharedXml = unzipEntryFromBuffer(buf, "xl/sharedStrings.xml") ?? "";
  const shared = sharedXml ? parseSharedStrings(sharedXml) : [];
  const matrix = extractSheetMatrix(sheetXml, shared, selection?.cellRange);
  const textPreview = matrix
    .map((row) => row.join("\t"))
    .join("\n")
    .slice(0, 8_000);
  const selectionApplied = Boolean(selection?.sheet || selection?.cellRange);
  return {
    ok: true,
    sheets: sheets.map((s) => s.name),
    sheet: wanted.name,
    textPreview,
    parseLevel: selectionApplied ? "structured_selection" : "text_preview",
    ...(selection ? { selection: { ...selection, sheet: wanted.name } } : {}),
  };
}

export function parseXlsxFile(
  xlsxPath: string,
  selection?: XlsxSelection | null,
): XlsxParseResult {
  let buf: Buffer;
  try {
    buf = readFileSync(xlsxPath);
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? `XLSX read failed: ${error.message}`.slice(0, 500)
          : "XLSX read failed",
    };
  }
  return parseXlsxBuffer(buf, selection);
}

/** Parse from in-memory bytes (no temp file / no system unzip). */
export function parseXlsxBytes(
  bytes: Uint8Array,
  selection?: XlsxSelection | null,
): XlsxParseResult {
  return parseXlsxBuffer(Buffer.from(bytes), selection);
}
