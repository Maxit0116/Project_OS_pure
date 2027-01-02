/**
 * PDF text page/partial parse — pure JS (no system `pdftotext` / Poppler).
 *
 * Extracts text from content streams (literal + FlateDecode via Node zlib).
 * Honest states: encrypted, scanned/empty text, partial pages, corrupt,
 * output cap — never claim full_text_parse without text.
 */
import { readFileSync } from "node:fs";
import { inflateSync, inflateRawSync } from "node:zlib";

export type PdfSelection = {
  pageStart?: number;
  pageEnd?: number;
};

export type PdfParseResult =
  | {
      ok: true;
      textPreview: string;
      parseLevel: "full_text_parse";
      pageCount?: number;
      selection?: PdfSelection;
      tool: "js_pdf";
      partialPages?: boolean;
    }
  | {
      ok: false;
      error: string;
      parseLevel: "unsupported";
      selection?: PdfSelection;
      /** Always false for bundled JS parser — kept for call-site compat. */
      toolMissing?: boolean;
      encrypted?: boolean;
      scannedOrEmpty?: boolean;
      timedOut?: boolean;
      cancelled?: boolean;
    };

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

/** @deprecated Bundled JS parser is always available — kept for call-site compat. */
export const PDFTOTEXT_MISSING_HINT =
  "Bundled JS PDF parser unavailable (unexpected) — page selection recorded but full_text_parse unavailable.";

/** Bundled JS parser is always present (no Poppler / pdftotext required). */
export function pdftotextAvailable(): boolean {
  return true;
}

function decodePdfLiteralString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    if (next == null) break;
    i += 1;
    if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next === "b") out += "\b";
    else if (next === "f") out += "\f";
    else if (next === "(" || next === ")" || next === "\\") out += next;
    else if (/[0-7]/.test(next)) {
      let oct = next;
      for (let k = 0; k < 2; k += 1) {
        const peek = raw[i + 1];
        if (peek && /[0-7]/.test(peek)) {
          oct += peek;
          i += 1;
        } else break;
      }
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += next;
    }
  }
  return out;
}

function decodePdfHexString(hex: string): string {
  const cleaned = hex.replace(/[^0-9a-fA-F]/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i += 2) {
    bytes.push(parseInt(cleaned.slice(i, i + 2).padEnd(2, "0"), 16));
  }
  // Best-effort Latin-1 / UTF-16BE detection for simple PDFs.
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
    }
    return out;
  }
  return Buffer.from(bytes).toString("latin1");
}

function extractTextFromContentStream(content: string): string {
  const parts: string[] = [];
  // Tj / ' / " operators with literal strings
  const litRe = /\((?:\\.|[^\\)])*\)\s*(?:Tj|TJ|'|")/g;
  let match: RegExpExecArray | null;
  while ((match = litRe.exec(content))) {
    const token = match[0]!;
    const inner = /^\(([\s\S]*)\)\s*(?:Tj|TJ|'|")$/.exec(token)?.[1];
    if (inner != null) parts.push(decodePdfLiteralString(inner));
  }
  // TJ arrays: [(Hello) -10 (World)] TJ
  const tjArrayRe = /\[([\s\S]*?)\]\s*TJ/g;
  while ((match = tjArrayRe.exec(content))) {
    const body = match[1] ?? "";
    const stringRe = /\((?:\\.|[^\\)])*\)|<([0-9A-Fa-f \r\n]+)>/g;
    let sm: RegExpExecArray | null;
    while ((sm = stringRe.exec(body))) {
      if (sm[0]!.startsWith("(")) {
        const inner = sm[0]!.slice(1, -1);
        parts.push(decodePdfLiteralString(inner));
      } else if (sm[1]) {
        parts.push(decodePdfHexString(sm[1]));
      }
    }
  }
  // Hex strings with Tj
  const hexRe = /<([0-9A-Fa-f \r\n]+)>\s*(?:Tj|')/g;
  while ((match = hexRe.exec(content))) {
    parts.push(decodePdfHexString(match[1] ?? ""));
  }
  return parts.join(" ").replace(/[ \t]+\n/g, "\n").replace(/\s+/g, " ").trim();
}

function tryInflate(data: Buffer): Buffer | null {
  try {
    return inflateSync(data, { maxOutputLength: DEFAULT_MAX_OUTPUT_BYTES });
  } catch {
    try {
      return inflateRawSync(data, { maxOutputLength: DEFAULT_MAX_OUTPUT_BYTES });
    } catch {
      return null;
    }
  }
}

function decodeStream(dict: string, streamData: Buffer): string {
  const filters: string[] = [];
  const filterMatch = /\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/.exec(dict);
  if (filterMatch) {
    const raw = filterMatch[1]!;
    if (raw.startsWith("[")) {
      for (const f of raw.matchAll(/\/([A-Za-z0-9]+)/g)) {
        filters.push(f[1]!);
      }
    } else {
      filters.push(raw.slice(1));
    }
  }
  let data = streamData;
  for (const filter of filters) {
    if (filter === "FlateDecode" || filter === "Fl") {
      const inflated = tryInflate(data);
      if (!inflated) return "";
      data = inflated;
    } else if (filter === "ASCII85Decode" || filter === "A85") {
      // Minimal ASCII85 — uncommon in simple text PDFs; skip rather than claim text.
      return "";
    } else if (filter === "ASCIIHexDecode" || filter === "AHx") {
      const hex = data.toString("latin1").replace(/[^0-9a-fA-F]/g, "");
      const bytes: number[] = [];
      for (let i = 0; i < hex.length; i += 2) {
        bytes.push(parseInt(hex.slice(i, i + 2).padEnd(2, "0"), 16));
      }
      data = Buffer.from(bytes);
    } else {
      // Unsupported filter (DCTDecode etc.) — no text claim from this stream.
      return "";
    }
  }
  return data.toString("latin1");
}

function extractStreams(pdf: Buffer): string[] {
  const latin = pdf.toString("latin1");
  const streams: string[] = [];
  const re = /<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)endstream/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(latin))) {
    const dict = match[1] ?? "";
    // Skip image/XObject-heavy streams without text operators later.
    const rawStream = match[2] ?? "";
    // PDF allows an optional \r before endstream already handled; trim one trailing \n/\r
    let streamBytes = Buffer.from(rawStream, "latin1");
    if (streamBytes.length > 0 && streamBytes[streamBytes.length - 1] === 0x0a) {
      streamBytes = streamBytes.subarray(0, streamBytes.length - 1);
    }
    if (streamBytes.length > 0 && streamBytes[streamBytes.length - 1] === 0x0d) {
      streamBytes = streamBytes.subarray(0, streamBytes.length - 1);
    }
    const lengthMatch = /\/Length\s+(\d+)/.exec(dict);
    if (lengthMatch) {
      const len = Number(lengthMatch[1]);
      if (Number.isFinite(len) && len >= 0 && len <= streamBytes.length) {
        streamBytes = streamBytes.subarray(0, len);
      }
    }
    const decoded = decodeStream(dict, streamBytes);
    if (decoded) streams.push(decoded);
  }
  return streams;
}

function countPages(pdfLatin: string): number | undefined {
  const countMatch = /\/Type\s*\/Pages[^>]*\/Count\s+(\d+)/.exec(pdfLatin);
  if (countMatch) return Number(countMatch[1]);
  const kids = [...pdfLatin.matchAll(/\/Type\s*\/Page(?![sA-Za-z])/g)];
  return kids.length || undefined;
}

function parsePdfBuffer(
  buf: Buffer,
  selection?: PdfSelection | null,
  options?: { maxOutputBytes?: number },
): PdfParseResult {
  const maxOutputBytes = options?.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  if (buf.byteLength < 5 || buf.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return {
      ok: false,
      parseLevel: "unsupported",
      error: "Not a PDF file (missing %PDF- header)",
      ...(selection ? { selection } : {}),
    };
  }
  const latin = buf.toString("latin1");
  if (/\/Encrypt\b/.test(latin)) {
    return {
      ok: false,
      parseLevel: "unsupported",
      encrypted: true,
      error: "PDF is encrypted — text extract unavailable without credentials (not attempted)",
      ...(selection ? { selection } : {}),
    };
  }

  const streams = extractStreams(buf);
  const pageCount = countPages(latin);
  let texts = streams.map(extractTextFromContentStream).filter(Boolean);

  // Optional page-range best-effort: when multiple content streams exist, slice
  // by 1-based indices. Not a full page-tree walk — honest about partial.
  const partialPages =
    selection?.pageStart != null || selection?.pageEnd != null ? true : undefined;
  if (partialPages && texts.length > 0) {
    const start = Math.max(1, selection?.pageStart ?? 1) - 1;
    const end = Math.min(texts.length, selection?.pageEnd ?? texts.length);
    texts = texts.slice(start, end);
  }

  const text = texts.join("\n\n").trim();
  if (!text) {
    return {
      ok: false,
      parseLevel: "unsupported",
      scannedOrEmpty: true,
      error:
        "PDF text extract empty — likely scanned/image-only pages; page selection recorded, no full_text_parse",
      ...(selection ? { selection } : {}),
      ...(pageCount != null ? {} : {}),
    };
  }
  if (Buffer.byteLength(text, "utf8") > maxOutputBytes) {
    return {
      ok: false,
      parseLevel: "unsupported",
      error: `PDF text extract exceeds ${maxOutputBytes}B cap`,
      ...(selection ? { selection } : {}),
    };
  }
  return {
    ok: true,
    parseLevel: "full_text_parse",
    textPreview: text.slice(0, 8_000),
    tool: "js_pdf",
    ...(pageCount != null ? { pageCount } : {}),
    ...(partialPages ? { partialPages: true } : {}),
    ...(selection ? { selection } : {}),
  };
}

/**
 * Sync parse from filesystem path. Prefer `parsePdfBytes` when bytes already held.
 */
export function parsePdfFile(
  pdfPath: string,
  selection?: PdfSelection | null,
  options?: { timeoutMs?: number; maxOutputBytes?: number },
): PdfParseResult {
  void options?.timeoutMs;
  let buf: Buffer;
  try {
    buf = readFileSync(pdfPath);
  } catch (error) {
    return {
      ok: false,
      parseLevel: "unsupported",
      error:
        error instanceof Error
          ? `PDF read failed: ${error.message}`.slice(0, 500)
          : "PDF read failed",
      ...(selection ? { selection } : {}),
    };
  }
  return parsePdfBuffer(buf, selection, options);
}

/** Parse from in-memory bytes (no temp file / no pdftotext). */
export function parsePdfBytes(
  bytes: Uint8Array,
  selection?: PdfSelection | null,
  options?: { maxOutputBytes?: number },
): PdfParseResult {
  return parsePdfBuffer(Buffer.from(bytes), selection, options);
}

/** Async parse with AbortSignal + soft timeout (CPU-bound JS extract). */
export function parsePdfFileAsync(
  pdfPath: string,
  selection?: PdfSelection | null,
  options?: {
    timeoutMs?: number;
    maxOutputBytes?: number;
    signal?: AbortSignal;
  },
): Promise<PdfParseResult> {
  if (options?.signal?.aborted) {
    return Promise.resolve({
      ok: false,
      parseLevel: "unsupported",
      cancelled: true,
      error: "PDF parse cancelled",
      ...(selection ? { selection } : {}),
    });
  }
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: PdfParseResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options?.signal?.removeEventListener("abort", onAbort);
      resolve(result);
    };
    const onAbort = () => {
      finish({
        ok: false,
        parseLevel: "unsupported",
        cancelled: true,
        error: "PDF parse cancelled",
        ...(selection ? { selection } : {}),
      });
    };
    options?.signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => {
      finish({
        ok: false,
        parseLevel: "unsupported",
        timedOut: true,
        error: `PDF parse timed out after ${timeoutMs}ms`,
        ...(selection ? { selection } : {}),
      });
    }, timeoutMs);

    // Yield once so abort/timeout can win on huge files before sync work.
    setImmediate(() => {
      if (settled) return;
      finish(parsePdfFile(pdfPath, selection, options));
    });
  });
}
