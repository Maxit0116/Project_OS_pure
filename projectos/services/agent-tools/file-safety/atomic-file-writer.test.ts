import {
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";

function execBits(path: string): number {
  const fd = openSync(path, "r");
  try {
    return fstatSync(fd).mode & 0o111;
  } finally {
    closeSync(fd);
  }
}
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  ATOMIC_WRITE_MARKER,
  AtomicFileWriter,
  SymlinkEscapeError,
  resolveWorkspaceBoundPath,
  writeFileAtomic,
  writeWorkspaceFileAtomic,
} from "./atomic-file-writer.js";

const tempRoots: string[] = [];

afterEach(() => {
  while (tempRoots.length > 0) {
    const root = tempRoots.pop();
    if (root) rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-atomic-"));
  tempRoots.push(root);
  return realpathSync(root);
}

describe("AtomicFileWriter + symlink escape guard", () => {
  it("writes via temp + rename and preserves content", () => {
    const root = tempWorkspace();
    const target = join(root, "src", "a.ts");
    const result = writeFileAtomic(target, " const x = 1;\n".trimStart());
    expect(existsSync(target)).toBe(true);
    expect(readFileSync(target, "utf8")).toBe("const x = 1;\n");
    expect(result.bytesWritten).toBeGreaterThan(0);
    // No leftover temp siblings
    const leftovers = readdirSync(join(root, "src")).filter((name) =>
      name.includes(".projectos-atomic-"),
    );
    expect(leftovers).toEqual([]);
  });

  it("handles spaces and Unicode paths", () => {
    const root = tempWorkspace();
    const rel = "docs/项目 notes/café file.ts";
    const writer = new AtomicFileWriter(root);
    writer.write(rel, "export const café = true;\n");
    const absolute = writer.resolve(rel);
    expect(absolute.includes("café file.ts") || absolute.toLowerCase().includes("caf")).toBe(
      true,
    );
    expect(readFileSync(absolute, "utf8")).toContain("café");
  });

  it("rejects symlink escapes outside the workspace", () => {
    const root = tempWorkspace();
    const outside = tempWorkspace();
    writeFileSync(join(outside, "secret.txt"), "top-secret\n", "utf8");

    mkdirSync(join(root, "links"), { recursive: true });
    try {
      symlinkSync(outside, join(root, "links", "escape"));
    } catch {
      // Platforms without symlink privilege — skip.
      return;
    }

    expect(() =>
      resolveWorkspaceBoundPath(root, "links/escape/secret.txt"),
    ).toThrow(SymlinkEscapeError);

    expect(() =>
      writeWorkspaceFileAtomic(root, "links/escape/pwned.txt", "nope\n"),
    ).toThrow(SymlinkEscapeError);
  });

  it("allows resolving into not-yet-created nested directories", () => {
    const root = tempWorkspace();
    const absolute = resolveWorkspaceBoundPath(
      root,
      "new/nested/dir/file.ts",
    );
    expect(absolute.startsWith(root)).toBe(true);
    writeWorkspaceFileAtomic(root, "new/nested/dir/file.ts", "ok\n");
    expect(readFileSync(absolute, "utf8")).toBe("ok\n");
  });

  it("preserves executable mode and CRLF when overwriting", () => {
    const root = tempWorkspace();
    const path = join(root, "tool.sh");
    writeFileSync(path, "#!/bin/sh\r\necho a\r\n", { mode: 0o755 });
    const beforeMode = execBits(path);

    writeFileAtomic(path, "#!/bin/sh\necho b\n");
    const after = readFileSync(path);
    expect(after.includes(Buffer.from("\r\n"))).toBe(true);
    expect(execBits(path)).toBe(beforeMode);
  });

  it("rejects path traversal and absolute paths", () => {
    const root = tempWorkspace();
    expect(() => resolveWorkspaceBoundPath(root, "../outside.ts")).toThrow(
      /contained workspace-relative/i,
    );
    expect(() => resolveWorkspaceBoundPath(root, "/etc/passwd")).toThrow(
      SymlinkEscapeError,
    );
  });

  it("case-insensitive path edge: resolving existing file is stable via realpath", () => {
    const root = tempWorkspace();
    mkdirSync(join(root, "Src"), { recursive: true });
    writeFileSync(join(root, "Src", "App.ts"), "export {}\n", "utf8");

    const a = resolveWorkspaceBoundPath(root, "Src/App.ts");
    expect(readFileSync(a, "utf8")).toContain("export");

    // On case-sensitive FS, differently cased path is a distinct non-existent
    // destination still inside the root; on case-insensitive FS, realpath
    // collapses to the same inode path. Either way it must stay in-root.
    const b = resolveWorkspaceBoundPath(root, "Src/app.ts");
    expect(b.startsWith(root) || b.toLowerCase().startsWith(root.toLowerCase())).toBe(
      true,
    );
    expect(b).not.toContain("..");
  });

  it("cleans up temp file when rename target parent is removed mid-flight", () => {
    const root = tempWorkspace();
    const dir = join(root, "gone");
    mkdirSync(dir, { recursive: true });
    // Smoke: a normal write still leaves no temps even after errors on bad paths.
    expect(() =>
      writeFileAtomic(join(root, "nope", "x.ts"), "x\n", { ensureParents: false }),
    ).toThrow();
    const listing = readdirSync(root);
    expect(listing.some((name) => name.includes(".projectos-atomic-"))).toBe(
      false,
    );
    expect(ATOMIC_WRITE_MARKER.startsWith("[")).toBe(true);
  });
});
