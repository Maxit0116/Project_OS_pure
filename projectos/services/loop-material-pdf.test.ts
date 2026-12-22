/**
 * Bundled JS PDF parser — no pdftotext / Poppler required.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";

import {
  parsePdfBytes,
  parsePdfFile,
  pdftotextAvailable,
} from "./loop-material-pdf.js";

function buildSimplePdf(text: string): Buffer {
  const content = `BT /F1 12 Tf 100 700 Td (${text}) Tj ET`;
  const objs: Buffer[] = [];
  objs.push(Buffer.from("1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n"));
  objs.push(Buffer.from("2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n"));
  objs.push(
    Buffer.from(
      "3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>endobj\n",
    ),
  );
  objs.push(
    Buffer.from(
      `4 0 obj<< /Length ${Buffer.byteLength(content)} >>stream\n${content}\nendstream\nendobj\n`,
    ),
  );
  objs.push(
    Buffer.from(
      "5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n",
    ),
  );
  const header = Buffer.from("%PDF-1.4\n");
  const body = Buffer.concat(objs);
  let offset = header.length;
  const offsets: number[] = [];
  for (const o of objs) {
    offsets.push(offset);
    offset += o.length;
  }
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${header.length + body.length}\n%%EOF\n`;
  return Buffer.concat([header, body, Buffer.from(xref), Buffer.from(trailer)]);
}

function buildFlatePdf(text: string): Buffer {
  const content = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const compressed = deflateSync(Buffer.from(content));
  const objs: Buffer[] = [];
  objs.push(Buffer.from("1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n"));
  objs.push(Buffer.from("2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n"));
  objs.push(
    Buffer.from(
      "3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>endobj\n",
    ),
  );
  const streamDict = `4 0 obj<< /Length ${compressed.length} /Filter /FlateDecode >>stream\n`;
  objs.push(
    Buffer.concat([
      Buffer.from(streamDict),
      compressed,
      Buffer.from("\nendstream\nendobj\n"),
    ]),
  );
  objs.push(
    Buffer.from(
      "5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n",
    ),
  );
  const header = Buffer.from("%PDF-1.4\n");
  const body = Buffer.concat(objs);
  let offset = header.length;
  const offsets: number[] = [];
  for (const o of objs) {
    offsets.push(offset);
    offset += o.length;
  }
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${header.length + body.length}\n%%EOF\n`;
  return Buffer.concat([header, body, Buffer.from(xref), Buffer.from(trailer)]);
}

describe("loop-material-pdf (bundled JS)", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports bundled parser available without system pdftotext", () => {
    expect(pdftotextAvailable()).toBe(true);
  });

  it("extracts literal Tj text to full_text_parse", () => {
    const pdf = buildSimplePdf("Hello Wave4B");
    const parsed = parsePdfBytes(pdf);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parseLevel).toBe("full_text_parse");
    expect(parsed.tool).toBe("js_pdf");
    expect(parsed.textPreview).toMatch(/Hello Wave4B/);
  });

  it("inflates FlateDecode content streams", () => {
    const pdf = buildFlatePdf("Flate Hello");
    const parsed = parsePdfBytes(pdf);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.textPreview).toMatch(/Flate Hello/);
  });

  it("rejects encrypted PDFs honestly", () => {
    const base = buildSimplePdf("secret");
    // Inject /Encrypt dictionary marker (honest fail-closed without decrypt).
    const latin = base.toString("latin1").replace(
      "/Type /Catalog",
      "/Encrypt 9 0 R /Type /Catalog",
    );
    const parsed = parsePdfBytes(Buffer.from(latin, "latin1"));
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.encrypted).toBe(true);
    expect(parsed.parseLevel).toBe("unsupported");
  });

  it("rejects corrupt / non-PDF without claiming full_text_parse", () => {
    const dir = mkdtempSync(join(tmpdir(), "pdf-bad-"));
    roots.push(dir);
    const path = join(dir, "bad.pdf");
    writeFileSync(path, "not a pdf");
    const parsed = parsePdfFile(path);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.parseLevel).toBe("unsupported");
  });
});
