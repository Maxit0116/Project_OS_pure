import { describe, expect, it } from "vitest";

import {
  detectPlainTextFormatId,
  parsePlainTextMaterial,
} from "./loop-material-plaintext.js";

describe("loop-material-plaintext full_text_parse", () => {
  it("detects format ids from mime/filename", () => {
    expect(
      detectPlainTextFormatId({ mimeType: "text/markdown", fileName: "a.md" }),
    ).toBe("markdown");
    expect(
      detectPlainTextFormatId({ mimeType: "application/json", fileName: "a.json" }),
    ).toBe("json");
    expect(detectPlainTextFormatId({ mimeType: "text/csv", fileName: "a.csv" })).toBe(
      "csv",
    );
  });

  it("parses plaintext / markdown / json / csv to full_text_parse", () => {
    for (const sample of [
      { formatId: "plaintext" as const, text: "hello requirement" },
      { formatId: "markdown" as const, text: "# Title\n\nbody" },
      { formatId: "json" as const, text: '{"ok":true}' },
      { formatId: "csv" as const, text: "a,b\n1,2\n" },
    ]) {
      const parsed = parsePlainTextMaterial({
        text: sample.text,
        formatId: sample.formatId,
      });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.parseLevel).toBe("full_text_parse");
      expect(parsed.textPreview).toContain(sample.text.slice(0, 8));
      expect(parsed.parseMessage).toMatch(/full_text_parse/);
    }
  });

  it("caps preview and rejects binary-looking content", () => {
    const long = "x".repeat(9_000);
    const capped = parsePlainTextMaterial({ text: long, formatId: "plaintext" });
    expect(capped.ok).toBe(true);
    if (capped.ok) {
      expect(capped.truncated).toBe(true);
      expect(capped.textPreview.length).toBe(8_000);
    }
    const binary = parsePlainTextMaterial({
      bytes: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
      formatId: "plaintext",
    });
    expect(binary.ok).toBe(false);
  });
});
