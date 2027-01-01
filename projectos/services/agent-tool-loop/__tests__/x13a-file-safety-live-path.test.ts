/**
 * X13-A — Live agent-tool-loop wiring for X12-A file/repo safety.
 *
 * Verifies that read/grep/glob/list_dir/write/edit/patch tools on the live
 * path enforce fidelity, ignore/secret exclusions, and lockfile guards.
 */

import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import {
  FILE_FIDELITY_MARKER,
  LOCKFILE_GUARD_MARKER,
} from "../file-safety.js";
import { editFileTool } from "../tools/edit-file.js";
import { editPatchTool } from "../tools/edit-patch.js";
import { globFilesTool } from "../tools/glob-files.js";
import { grepSearchTool } from "../tools/grep-search.js";
import { listDirTool } from "../tools/list-dir.js";
import { applyMultiFilePatchTool } from "../tools/multi-file-patch.js";
import { editFilePatchTool } from "../tools/patch-edit.js";
import { readFileTool } from "../tools/read-file.js";
import { writeFileTool } from "../tools/write-file.js";
import type { AgentToolExecutionContext } from "../types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x13a-safety-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "src", "app.ts"),
    "export const value = 1;\n",
    "utf8",
  );
  return root;
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj",
    runId: "run_x13a_safety",
    nodeId: "node",
    projectOSRoot: join(root, ".projectos"),
    policy: {
      ...writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["src", ".", "package.json", "package-lock.json"],
      }),
      allowedReadPaths: ["src", ".", "package.json", "package-lock.json"],
    },
    permissionRules: [{ effect: "allow", tool: "*" }],
  };
}

describe("X13-A read_file fidelity on live path", () => {
  it("refuses binary files with FILE_FIDELITY marker", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src", "blob.bin"), Buffer.from([0x00, 0x01, 0xff]));
    const result = await readFileTool.execute(
      { path: "src/blob.bin" },
      ctxFor(root),
    );
    expect(result.ok).toBe(false);
    expect(result.isError).toBe(true);
    expect(result.content).toContain(FILE_FIDELITY_MARKER);
    expect(result.content).toMatch(/binary/i);
    expect(result.data?.reason).toBe("binary");
  });

  it("refuses oversized files before loading into context", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src", "big.txt"), "abcdefghij");
    const result = await readFileTool.execute(
      { path: "src/big.txt", maxBytes: 4 },
      ctxFor(root),
    );
    expect(result.ok).toBe(false);
    expect(result.content).toContain(FILE_FIDELITY_MARKER);
    expect(result.content).toMatch(/max|too|bytes/i);
    expect(result.data?.reason).toBe("too_large");
  });

  it("still reads ordinary source with line numbers", async () => {
    const root = tempWorkspace();
    const result = await readFileTool.execute(
      { path: "src/app.ts" },
      ctxFor(root),
    );
    expect(result.ok).toBe(true);
    expect(result.content).toMatch(/export const value/);
    expect(result.data?.path).toBe("src/app.ts");
  });
});

describe("X13-A discovery ignore / secret exclusions", () => {
  it("glob/list_dir/grep hide default secrets and gitignored paths", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, ".gitignore"), "*.secret\n");
    writeFileSync(join(root, ".env"), "SECRET=1\n");
    writeFileSync(join(root, "token.pem"), "PEM\n");
    writeFileSync(join(root, "id_rsa"), "KEY\n");
    writeFileSync(join(root, "hidden.secret"), "secret-marker-xyz\n");
    writeFileSync(join(root, "src", "visible.ts"), "export const visible = 1;\n");

    const ctx = ctxFor(root);

    const glob = await globFilesTool.execute({ pattern: "**/*" }, ctx);
    expect(glob.ok).toBe(true);
    const globText = glob.content;
    expect(globText).toContain("src/visible.ts");
    expect(globText).not.toContain(".env");
    expect(globText).not.toContain("token.pem");
    expect(globText).not.toContain("id_rsa");
    expect(globText).not.toContain("hidden.secret");

    const listed = await listDirTool.execute({ path: "." }, ctx);
    expect(listed.ok).toBe(true);
    expect(listed.content).toContain("src/");
    expect(listed.content).not.toMatch(/(^|\n)\.env(\n|$)/);
    expect(listed.content).not.toContain("token.pem");
    expect(listed.content).not.toContain("hidden.secret");

    const grep = await grepSearchTool.execute(
      { pattern: "secret-marker-xyz", literal: true },
      ctx,
    );
    expect(grep.ok).toBe(true);
    expect(grep.content).toBe("(no matches)");
  });

  it("include_ignored=true opts out of ignore filtering", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, ".env"), "FINDME_ENV=1\n");
    writeFileSync(join(root, ".gitignore"), "*.secret\n");
    writeFileSync(join(root, "hidden.secret"), "FINDME_SECRET\n");
    const ctx = ctxFor(root);

    const glob = await globFilesTool.execute(
      { pattern: "**/*", include_ignored: true },
      ctx,
    );
    expect(glob.ok).toBe(true);
    expect(glob.content).toContain(".env");
    expect(glob.content).toContain("hidden.secret");
    expect(glob.data?.includeIgnored).toBe(true);

    const grep = await grepSearchTool.execute(
      { pattern: "FINDME_SECRET", literal: true, include_ignored: true },
      ctx,
    );
    expect(grep.ok).toBe(true);
    expect(grep.content).toContain("hidden.secret");
  });
});

describe("X13-A lockfile / generated guards on write tools", () => {
  it("write_file blocks package-lock.json with actionable message", async () => {
    const root = tempWorkspace();
    const result = await writeFileTool.execute(
      { path: "package-lock.json", contents: "{}\n" },
      ctxFor(root),
    );
    expect(result.ok).toBe(false);
    expect(result.content).toContain(LOCKFILE_GUARD_MARKER);
    expect(result.content).toMatch(/npm install/);
    expect(result.data?.lockfileGuarded).toBe(true);
  });

  it("write_file allowLockfileMutation overrides the guard", async () => {
    const root = tempWorkspace();
    const result = await writeFileTool.execute(
      {
        path: "package-lock.json",
        contents: '{"lockfileVersion": 1}\n',
        allowLockfileMutation: true,
      },
      ctxFor(root),
    );
    expect(result.ok).toBe(true);
    expect(readFileSync(join(root, "package-lock.json"), "utf8")).toContain(
      "lockfileVersion",
    );
  });

  it("edit_file blocks *.min.js generated artifacts", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src", "app.min.js"), "const a=1;\n");
    const result = await editFileTool.execute(
      {
        path: "src/app.min.js",
        old_string: "const a=1;",
        new_string: "const a=2;",
      },
      ctxFor(root),
    );
    expect(result.ok).toBe(false);
    expect(result.content).toContain(LOCKFILE_GUARD_MARKER);
    expect(result.content).toMatch(/minif|rebuild/i);
  });

  it("edit_patch and edit_file_patch refuse Cargo.lock", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "Cargo.lock"), "version = 3\n");
    const ctx = ctxFor(root);

    const patch = await editPatchTool.execute(
      {
        path: "Cargo.lock",
        hunks: [{ oldText: "version = 3", newText: "version = 4" }],
      },
      ctx,
    );
    expect(patch.ok).toBe(false);
    expect(patch.content).toContain(LOCKFILE_GUARD_MARKER);

    const filePatch = await editFilePatchTool.execute(
      {
        path: "Cargo.lock",
        old_string: "version = 3",
        new_string: "version = 4",
      },
      ctx,
    );
    expect(filePatch.ok).toBe(false);
    expect(filePatch.content).toContain(LOCKFILE_GUARD_MARKER);
  });

  it("apply_multi_file_patch refuses when any path is a lockfile", async () => {
    const root = tempWorkspace();
    const result = await applyMultiFilePatchTool.execute(
      {
        edits: [
          {
            path: "src/ok.ts",
            contents: "export const ok = 1;\n",
            create: true,
          },
          {
            path: "pnpm-lock.yaml",
            contents: "lockfileVersion: 9\n",
            create: true,
          },
        ],
      },
      ctxFor(root),
    );
    expect(result.ok).toBe(false);
    expect(result.content).toContain(LOCKFILE_GUARD_MARKER);
    expect(result.data?.path).toBe("pnpm-lock.yaml");
  });

  it("write_file preserves CRLF and UTF-8 BOM on overwrite", async () => {
    const root = tempWorkspace();
    const absolute = join(root, "src", "crlf.ts");
    const original = "\uFEFFexport const a = 1;\r\n";
    writeFileSync(absolute, original, "utf8");

    const result = await writeFileTool.execute(
      {
        path: "src/crlf.ts",
        contents: "export const a = 2;\n",
      },
      ctxFor(root),
    );
    expect(result.ok).toBe(true);
    const written = readFileSync(absolute);
    expect(written[0]).toBe(0xef);
    expect(written[1]).toBe(0xbb);
    expect(written[2]).toBe(0xbf);
    const text = written.toString("utf8");
    expect(text).toContain("\r\n");
    expect(text).toContain("a = 2");
  });

  it("write_file keeps protected-files behavior ahead of lockfile gate", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "package.json"), '{"name":"x"}\n');
    const result = await writeFileTool.execute(
      { path: "package.json", contents: '{"name":"y"}\n' },
      {
        ...ctxFor(root),
        protectedPaths: ["package.json"],
      },
    );
    expect(result.ok).toBe(false);
    expect(result.content).toMatch(/PROTECTED_FILE/);
    expect(result.data?.protected).toBe(true);
  });
});

describe("X13-A executable mode via recoverable write kernel", () => {
  it("overwrite of +x script keeps executable bit (kernel)", async () => {
    const root = tempWorkspace();
    const absolute = join(root, "src", "run.sh");
    writeFileSync(absolute, "#!/bin/sh\necho hi\n", { mode: 0o755 });
    chmodSync(absolute, 0o755);
    expect((statSync(absolute).mode & 0o111) !== 0).toBe(true);

    const result = await writeFileTool.execute(
      {
        path: "src/run.sh",
        contents: "#!/bin/sh\necho hello\n",
      },
      ctxFor(root),
    );
    expect(result.ok).toBe(true);
    expect((statSync(absolute).mode & 0o111) !== 0).toBe(true);
  });
});
