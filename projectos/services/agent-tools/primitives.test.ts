import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { WorkspaceIgnoreMatcher } from "./file-safety/index.js";
import {
  globWorkspaceFiles,
  grepWorkspaceFiles,
  readWorkspaceTextFile,
  writeWorkspaceTextFile,
} from "./primitives.js";

const tempRoots: string[] = [];

afterEach(() => {
  while (tempRoots.length > 0) {
    const root = tempRoots.pop();
    if (root) rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-primitives-"));
  tempRoots.push(root);
  return realpathSync(root);
}

describe("agent-tools primitives + ignore wiring", () => {
  it("read/glob/grep honor ignore rules by default", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, ".gitignore"), "*.secret\nbuild/\n", "utf8");
    writeFileSync(join(root, "visible.ts"), "export const visible = 1;\n", "utf8");
    writeFileSync(join(root, "token.secret"), "SECRET_VALUE\n", "utf8");
    mkdirSync(join(root, "build"), { recursive: true });
    writeFileSync(join(root, "build", "out.js"), "console.log(1)\n", "utf8");

    const denied = readWorkspaceTextFile(root, "token.secret");
    expect(denied.ok).toBe(false);

    const allowed = readWorkspaceTextFile(root, "visible.ts");
    expect(allowed.ok).toBe(true);

    const glob = globWorkspaceFiles(root, "**/*");
    expect(glob.ok).toBe(true);
    if (glob.ok) {
      expect(glob.matches).toContain("visible.ts");
      expect(glob.matches).not.toContain("token.secret");
      expect(glob.matches.some((m) => m.startsWith("build/"))).toBe(false);
    }

    const grep = grepWorkspaceFiles(root, "visible");
    expect(grep.ok).toBe(true);
    if (grep.ok) {
      expect(grep.hits.some((h) => h.path === "visible.ts")).toBe(true);
      expect(grep.hits.some((h) => h.path.endsWith(".secret"))).toBe(false);
    }
  });

  it("supports clean opt-out via respectIgnore: false", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, ".env"), "FOO=1\n", "utf8");
    const optedOut = readWorkspaceTextFile(root, ".env", {
      respectIgnore: false,
    });
    expect(optedOut.ok).toBe(true);

    const viaMatcher = readWorkspaceTextFile(root, ".env", {
      ignoreMatcher: WorkspaceIgnoreMatcher.disabled(),
    });
    expect(viaMatcher.ok).toBe(true);
  });

  it("rejects binary reads through fidelity guard", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "x.bin"), Buffer.from([0x00, 0x01, 0x02]));
    const result = readWorkspaceTextFile(root, "x.bin");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/binary|FILE_FIDELITY/i);
    }
  });

  it("write helper blocks lockfiles and atomically writes source", () => {
    const root = tempWorkspace();
    const blocked = writeWorkspaceTextFile(root, "package-lock.json", "{}\n");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.error).toMatch(/LOCKFILE_GUARD|npm install/);
    }

    const forced = writeWorkspaceTextFile(root, "package-lock.json", "{}\n", {
      lockfile: { allowLockfileMutation: true },
    });
    expect(forced.ok).toBe(true);

    const written = writeWorkspaceTextFile(
      root,
      "src/hello.ts",
      "export const hello = 1;\n",
    );
    expect(written.ok).toBe(true);
    const readBack = readWorkspaceTextFile(root, "src/hello.ts");
    expect(readBack.ok).toBe(true);
    if (readBack.ok) expect(readBack.text).toContain("hello");
  });
});
