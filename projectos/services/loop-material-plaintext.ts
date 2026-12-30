/**
 * Plain-text / Markdown / JSON / CSV / log full_text_parse helper.
 * No external binaries — UTF-8 decode + capped preview. Claims full_text_parse
 * only when bytes decode cleanly (not binary garbage).
 */
export type PlainTextMaterialFormatId =
  | "plaintext"
  | "markdown"
  | "json"
  | "csv"
  | "log"
  | "text";

export type PlainTextParseResult =
  | {
      ok: true;
      parseLevel: "full_text_parse";
      textPreview: string;
      parseMessage: string;
      formatId: PlainTextMaterialFormatId;
      truncated: boolean;
      measuredChars: number;
    }
  | {
      ok: false;
      parseLevel: "unsupported";
      error: string;
    };

const DEFAULT_PREVIEW_CHARS = 8_000;
const DEFAULT_MAX_CHARS = 2_000_000;

function looksMostlyText(text: string): boolean {
  if (!text) return true;
  let weird = 0;
  const sample = text.slice(0, 4_000);
  for (let i = 0; i < sample.length; i += 1) {
    const code = sample.charCodeAt(i);
    // NUL / C0 controls except tab/lf/cr
    if (code === 0) return false;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) weird += 1;
  }
  return weird / Math.max(1, sample.length) < 0.02;
}

export function detectPlainTextFormatId(input: {
  mimeType?: string | null;
  fileName?: string | null;
}): PlainTextMaterialFormatId {
  const mime = (input.mimeType ?? "").trim().toLowerCase();
  const name = (input.fileName ?? "").trim();
  if (mime === "text/csv" || /\.csv$/i.test(name)) return "csv";
  if (mime === "application/json" || /\.json$/i.test(name)) return "json";
  if (mime === "text/markdown" || /\.md$/i.test(name)) return "markdown";
  if (mime === "text/x-log" || /\.log$/i.test(name)) return "log";
  if (mime === "text/plain" || /\.txt$/i.test(name)) return "plaintext";
  return "text";
}

/**
 * Parse plain-text family materials into full_text_parse (capped preview).
 * CSV here is raw full text — structured_selection remains the table path.
 */
export function parsePlainTextMaterial(
  input: {
    text?: string;
    bytes?: Uint8Array;
    mimeType?: string | null;
    fileName?: string | null;
    formatId?: PlainTextMaterialFormatId;
  },
  options?: { previewChars?: number; maxChars?: number },
): PlainTextParseResult {
  const previewChars = options?.previewChars ?? DEFAULT_PREVIEW_CHARS;
  const maxChars = options?.maxChars ?? DEFAULT_MAX_CHARS;
  const formatId =
    input.formatId ??
    detectPlainTextFormatId({
      ...(input.mimeType !== undefined ? { mimeType: input.mimeType } : {}),
      ...(input.fileName !== undefined ? { fileName: input.fileName } : {}),
    });

  let text = input.text;
  if (text == null && input.bytes) {
    try {
      text = Buffer.from(input.bytes).toString("utf8");
    } catch {
      return {
        ok: false,
        parseLevel: "unsupported",
        error: "Failed to decode material bytes as UTF-8",
      };
    }
  }
  if (text == null) {
    return {
      ok: false,
      parseLevel: "unsupported",
      error: "No text or bytes provided for plain-text parse",
    };
  }
  if (!looksMostlyText(text)) {
    return {
      ok: false,
      parseLevel: "unsupported",
      error: "Content does not look like plain text (binary/control-heavy)",
    };
  }
  if (text.length > maxChars) {
    text = text.slice(0, maxChars);
  }
  const truncated = text.length > previewChars;
  const textPreview = text.slice(0, previewChars);
  return {
    ok: true,
    parseLevel: "full_text_parse",
    textPreview,
    truncated,
    measuredChars: text.length,
    formatId,
    parseMessage: truncated
      ? `${formatId} full_text_parse (preview capped at ${previewChars} chars)`
      : `${formatId} full_text_parse`,
  };
}
