/**
 * X12-A — File fidelity guards for agent read/write.
 *
 * Pre-read: reject binary files and enforce max read size.
 * Write preservation: keep original EOL style, UTF-8 BOM, and POSIX +x bits.
 */

import {
  existsSync,
  fchmodSync,
  openSync,
  readFileSync,
  closeSync,
  fstatSync,
  statSync,
} from "node:fs";

/**
 * Read POSIX mode bits via `fstatSync`.
 *
 * Workbench CI ambient `node:fs` types omit `mode` on `statSync()` but include
 * it on `fstatSync()`, so prefer the fd-based path for portability.
 */
function readFileModeBits(absolutePath: string): number | undefined {
  try {
    const fd = openSync(absolutePath, "r");
    try {
      return fstatSync(fd).mode;
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

export const FILE_FIDELITY_MARKER = "[FILE_FIDELITY]";

/** Default max bytes for a single agent file read (1 MiB). */
export const DEFAULT_MAX_READ_BYTES = 1_048_576;

/** How many leading bytes to scan for nulls / magic signatures. */
export const BINARY_SCAN_BYTES = 8_192;

export type LineEnding = "\n" | "\r\n";

export interface FileFidelityReadOptions {
  /** Max bytes allowed for a text read. Default {@link DEFAULT_MAX_READ_BYTES}. */
  maxBytes?: number;
  /** When true, skip binary detection (not recommended). */
  allowBinary?: boolean;
}

export interface FileFidelityReadResult {
  ok: true;
  buffer: Buffer;
  text: string;
  hadBom: boolean;
  lineEnding: LineEnding;
  byteLength: number;
}

export interface FileFidelityReadDenial {
  ok: false;
  reason: "binary" | "too_large" | "io_error";
  message: string;
  byteLength?: number;
}

export type FileFidelityInspectResult =
  | FileFidelityReadResult
  | FileFidelityReadDenial;

export interface WritePreservationHints {
  hadBom: boolean;
  lineEnding: LineEnding;
  /** Full POSIX mode bits when known (e.g. 0o100755). */
  mode?: number;
}

/** Common binary magic-byte prefixes. */
const MAGIC_SIGNATURES: readonly Buffer[] = [
  Buffer.from([0x89, 0x50, 0x4e, 0x47]), // PNG
  Buffer.from([0xff, 0xd8, 0xff]), // JPEG
  Buffer.from("GIF87a", "ascii"),
  Buffer.from("GIF89a", "ascii"),
  Buffer.from("%PDF", "ascii"),
  Buffer.from([0x50, 0x4b, 0x03, 0x04]), // ZIP / jar / docx
  Buffer.from([0x50, 0x4b, 0x05, 0x06]), // empty ZIP
  Buffer.from([0x7f, 0x45, 0x4c, 0x46]), // ELF
  Buffer.from([0x00, 0x61, 0x73, 0x6d]), // WASM
  Buffer.from([0x1f, 0x8b]), // gzip
  Buffer.from([0x42, 0x5a, 0x68]), // bzip2
  Buffer.from([0x00, 0x00, 0x01, 0x00]), // ICO
  Buffer.from([0x49, 0x49, 0x2a, 0x00]), // TIFF LE
  Buffer.from([0x4d, 0x4d, 0x00, 0x2a]), // TIFF BE
  Buffer.from([0x52, 0x49, 0x46, 0x46]), // RIFF (webp/wav/avi)
];

export function looksLikeBinary(buffer: Buffer): boolean {
  const scan = buffer.subarray(0, Math.min(buffer.length, BINARY_SCAN_BYTES));
  for (const magic of MAGIC_SIGNATURES) {
    if (scan.length >= magic.length && scan.subarray(0, magic.length).equals(magic)) {
      return true;
    }
  }
  // UTF-8 BOM is text — skip the BOM when scanning for nulls.
  let offset = 0;
  if (
    scan.length >= 3 &&
    scan[0] === 0xef &&
    scan[1] === 0xbb &&
    scan[2] === 0xbf
  ) {
    offset = 3;
  }
  for (let i = offset; i < scan.length; i += 1) {
    if (scan[i] === 0) return true;
  }
  return false;
}

export function detectUtf8Bom(buffer: Buffer): boolean {
  return (
    buffer.length >= 3 &&
    buffer[0] === 0xef &&
    buffer[1] === 0xbb &&
    buffer[2] === 0xbf
  );
}

export function detectLineEnding(text: string): LineEnding {
  const crlf = text.indexOf("\r\n");
  const lf = text.indexOf("\n");
  if (crlf !== -1 && (lf === -1 || crlf <= lf)) return "\r\n";
  return "\n";
}

export function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Normalize arbitrary content to the original file's EOL style and restore BOM.
 */
export function preserveWritePayload(
  content: string,
  hints: Pick<WritePreservationHints, "hadBom" | "lineEnding">,
): string {
  let body = stripUtf8Bom(content);
  body = normalizeLineEndings(body, hints.lineEnding);
  if (hints.hadBom) {
    return `\uFEFF${body}`;
  }
  return body;
}

export function normalizeLineEndings(text: string, ending: LineEnding): string {
  const unified = text.replace(/\r\n/gu, "\n").replace(/\r/gu, "\n");
  return ending === "\r\n" ? unified.replace(/\n/gu, "\r\n") : unified;
}

export function isExecutableMode(mode: number): boolean {
  return (mode & 0o111) !== 0;
}

/**
 * Inspect + read a file for agent text consumption. Rejects binaries and
 * oversized files with actionable messages.
 */
export function inspectTextFile(
  absolutePath: string,
  options: FileFidelityReadOptions = {},
): FileFidelityInspectResult {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_READ_BYTES;
  let byteLength = 0;
  try {
    byteLength = statSync(absolutePath).size;
  } catch (error) {
    return {
      ok: false,
      reason: "io_error",
      message:
        `${FILE_FIDELITY_MARKER} Failed to read \`${absolutePath}\`: ` +
        `${error instanceof Error ? error.message : String(error)}`,
    };
  }

  if (byteLength > maxBytes) {
    return {
      ok: false,
      reason: "too_large",
      byteLength,
      message:
        `${FILE_FIDELITY_MARKER} Refused to read \`${absolutePath}\` ` +
        `(${byteLength} bytes > max ${maxBytes}). ` +
        `Raise maxBytes only when intentionally loading a large text file.`,
    };
  }

  let buffer: Buffer;
  try {
    buffer = readFileSync(absolutePath);
  } catch (error) {
    return {
      ok: false,
      reason: "io_error",
      message:
        `${FILE_FIDELITY_MARKER} Failed to read \`${absolutePath}\`: ` +
        `${error instanceof Error ? error.message : String(error)}`,
    };
  }

  if (options.allowBinary !== true && looksLikeBinary(buffer)) {
    return {
      ok: false,
      reason: "binary",
      byteLength: buffer.byteLength,
      message:
        `${FILE_FIDELITY_MARKER} Refused to read binary file \`${absolutePath}\` ` +
        `(null bytes or known binary magic detected). ` +
        `Use a binary-aware tool instead of text read.`,
    };
  }

  const hadBom = detectUtf8Bom(buffer);
  const text = buffer.toString("utf8");
  return {
    ok: true,
    buffer,
    text,
    hadBom,
    lineEnding: detectLineEnding(stripUtf8Bom(text)),
    byteLength: buffer.byteLength,
  };
}

/**
 * Capture preservation hints from an existing file (or defaults for creates).
 */
export function captureWriteHints(absolutePath: string): WritePreservationHints {
  if (!existsSync(absolutePath)) {
    return { hadBom: false, lineEnding: "\n" };
  }
  try {
    const buffer = readFileSync(absolutePath);
    const hadBom = detectUtf8Bom(buffer);
    const text = buffer.toString("utf8");
    const lineEnding = detectLineEnding(stripUtf8Bom(text));
    const mode = readFileModeBits(absolutePath);
    return {
      hadBom,
      lineEnding,
      ...(mode !== undefined ? { mode } : {}),
    };
  } catch {
    return { hadBom: false, lineEnding: "\n" };
  }
}

/**
 * Re-apply executable bits after a write when the original file was +x.
 * No-op on platforms / filesystems that ignore mode bits.
 */
export function restoreExecutableMode(
  absolutePath: string,
  previousMode: number | undefined,
): void {
  if (previousMode === undefined || !isExecutableMode(previousMode)) return;
  try {
    const fd = openSync(absolutePath, "r+");
    try {
      const current = fstatSync(fd).mode;
      const next = current | (previousMode & 0o111);
      if (next !== current) {
        fchmodSync(fd, next & 0o7777);
      }
    } finally {
      closeSync(fd);
    }
  } catch {
    // Best-effort: Windows / exotic FS may reject chmod.
  }
}

/** Class-style façade. */
export class FileFidelity {
  constructor(private readonly defaults: FileFidelityReadOptions = {}) {}

  read(
    absolutePath: string,
    options: FileFidelityReadOptions = {},
  ): FileFidelityInspectResult {
    return inspectTextFile(absolutePath, { ...this.defaults, ...options });
  }

  prepareWrite(
    absolutePath: string,
    content: string,
  ): { payload: string; hints: WritePreservationHints } {
    const hints = captureWriteHints(absolutePath);
    return {
      payload: preserveWritePayload(content, hints),
      hints,
    };
  }

  afterWrite(absolutePath: string, hints: WritePreservationHints): void {
    restoreExecutableMode(absolutePath, hints.mode);
  }
}
