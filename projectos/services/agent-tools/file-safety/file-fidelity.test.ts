import {
  closeSync,
  fstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

function fileMode(path: string): number {
  const fd = openSync(path, "r");
  try {
    return fstatSync(fd).mode;
  } finally {
    closeSync(fd);
  }
}
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  FILE_FIDELITY_MARKER,
  FileFidelity,
  detectLineEnding,
  detectUtf8Bom,
  inspectTextFile,
  looksLikeBinary,
  preserveWritePayload,
  restoreExecutableMode,
} from "./file-fidelity.js";

const tempRoots: string[] = [];

afterEach(() => {
  while (tempRoots.length > 0) {
    const root = tempRoots.pop();
    if (root) rmSync(root, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-fidelity-"));
  tempRoots.push(root);
  return root;
}

describe("FileFidelity", () => {
  it("detects binary via null bytes and magic signatures", () => {
    expect(looksLikeBinary(Buffer.from("hello\0world"))).toBe(true);
    expect(looksLikeBinary(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).toBe(
      true,
    );
    expect(looksLikeBinary(Buffer.from("%PDF-1.7"))).toBe(true);
    expect(looksLikeBinary(Buffer.from("plain text\n"))).toBe(false);
    // UTF-8 BOM + text is not binary
    expect(
      looksLikeBinary(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("hi")])),
    ).toBe(false);
  });

  it("rejects binary and oversized reads with actionable messages", () => {
    const root = tempDir();
    const binPath = join(root, "blob.bin");
    writeFileSync(binPath, Buffer.from([0x00, 0x01, 0x02, 0xff]));
    const denied = inspectTextFile(binPath);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.reason).toBe("binary");
      expect(denied.message).toContain(FILE_FIDELITY_MARKER);
    }

    const bigPath = join(root, "big.txt");
    writeFileSync(bigPath, "x".repeat(100));
    const tooBig = inspectTextFile(bigPath, { maxBytes: 10 });
    expect(tooBig.ok).toBe(false);
    if (!tooBig.ok) {
      expect(tooBig.reason).toBe("too_large");
      expect(tooBig.message).toContain("max 10");
    }
  });

  it("preserves CRLF vs LF and UTF-8 BOM on write payload", () => {
    const crlf = "line1\r\nline2\r\n";
    expect(detectLineEnding(crlf)).toBe("\r\n");
    expect(detectLineEnding("a\nb\n")).toBe("\n");

    const withBom = Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from("a\r\nb")]);
    expect(detectUtf8Bom(withBom)).toBe(true);

    const preserved = preserveWritePayload("a\nb\n", {
      hadBom: true,
      lineEnding: "\r\n",
    });
    expect(preserved.startsWith("\uFEFF")).toBe(true);
    expect(preserved).toBe("\uFEFFa\r\nb\r\n");
  });

  it("FileFidelity.prepareWrite + afterWrite keep +x mode bits", () => {
    const root = tempDir();
    const script = join(root, "run.sh");
    writeFileSync(script, "#!/bin/sh\necho hi\n", { mode: 0o755 });
    const before = fileMode(script);

    const fidelity = new FileFidelity();
    const { payload, hints } = fidelity.prepareWrite(
      script,
      "#!/bin/sh\necho hello\n",
    );
    writeFileSync(script, payload, { mode: 0o644 });
    fidelity.afterWrite(script, hints);
    restoreExecutableMode(script, hints.mode);

    const after = fileMode(script);
    expect(after & 0o111).toBe(before & 0o111);
    expect(readFileSync(script, "utf8")).toContain("echo hello");
  });

  it("reads text files successfully", () => {
    const root = tempDir();
    const path = join(root, "a.ts");
    writeFileSync(path, "export const x = 1;\n", "utf8");
    const result = inspectTextFile(path);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toContain("export const x");
      expect(result.lineEnding).toBe("\n");
    }
  });
});
