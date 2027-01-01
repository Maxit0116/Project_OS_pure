import { describe, expect, it } from "vitest";

import {
  GitEtiquette,
  parseConventionalSubject,
  type GitRunner,
} from "../git-etiquette.js";

function stubGit(handlers: Record<string, string>): GitRunner {
  return (args) => {
    const key = args.join(" ");
    for (const [pattern, stdout] of Object.entries(handlers)) {
      if (key.includes(pattern)) {
        return { status: 0, stdout, stderr: "" };
      }
    }
    return { status: 1, stdout: "", stderr: `unhandled: ${key}` };
  };
}

describe("GitEtiquette", () => {
  it("snapshots staged paths and warns before clobbering them", () => {
    const git = stubGit({
      "diff --cached --name-only -z": "src/a.ts\0src/b.ts\0",
    });
    const etiquette = new GitEtiquette({
      gitRunner: git,
      now: () => 42,
      defaultGuardMode: "warn",
    });
    const snap = etiquette.snapshotStaged("/repo");
    expect(snap.paths).toEqual(["src/a.ts", "src/b.ts"]);
    expect(snap.capturedAtMs).toBe(42);

    const safe = etiquette.guardMutations(["src/c.ts"]);
    expect(safe.ok).toBe(true);
    expect(safe.conflictingPaths).toEqual([]);

    const conflict = etiquette.guardMutations(["src/a.ts", "docs/x.md"]);
    expect(conflict.ok).toBe(true);
    expect(conflict.blocked).toBe(false);
    expect(conflict.conflictingPaths).toEqual(["src/a.ts"]);
    expect(conflict.warnings[0]).toMatch(/clobber/);
  });

  it("blocks mutations in block mode", () => {
    const etiquette = new GitEtiquette({
      gitRunner: stubGit({
        "diff --cached --name-only -z": "staged.ts\0",
      }),
      defaultGuardMode: "block",
    });
    etiquette.snapshotStaged("/repo");
    const result = etiquette.guardMutations(["staged.ts"]);
    expect(result.ok).toBe(false);
    expect(result.blocked).toBe(true);
    expect(result.conflictingPaths).toEqual(["staged.ts"]);
  });

  it("detects Conventional Commits from recent log subjects", () => {
    const etiquette = new GitEtiquette({
      gitRunner: stubGit({
        "log -n20 --pretty=format:%s": [
          "feat: add ledger",
          "fix(api): handle null",
          "chore: bump deps",
          "WIP messy",
          "docs: readme",
        ].join("\n"),
      }),
    });
    const style = etiquette.detectCommitStyle("/repo");
    expect(style.conventional).toBe(true);
    expect(style.types).toEqual(
      expect.arrayContaining(["feat", "fix", "chore", "docs"]),
    );
    expect(style.suggestedType).toBeTruthy();
    expect(style.conventionalRatio).toBeGreaterThan(0.5);
  });

  it("formats conventional messages with Co-authored-by trailers", () => {
    const etiquette = new GitEtiquette();
    const msg = etiquette.formatCommitMessage({
      type: "feat",
      scope: "devtool-dx",
      subject: "add spend ledger.",
      body: "Tracks USD/CNY with cache discounts.",
      coAuthors: ["Ada Lovelace <ada@example.com>", "bob@example.com"],
      forceConventional: true,
    });
    expect(msg.startsWith("feat(devtool-dx): add spend ledger")).toBe(true);
    expect(msg).toContain("Tracks USD/CNY with cache discounts.");
    expect(msg).toContain("Co-authored-by: Ada Lovelace <ada@example.com>");
    expect(msg).toContain("Co-authored-by: Co-Author <bob@example.com>");
  });

  it("formats a plain subject when the repo is not conventional", () => {
    const etiquette = new GitEtiquette();
    const msg = etiquette.formatCommitMessage({
      subject: "Update pricing table",
      style: {
        conventional: false,
        conventionalRatio: 0,
        types: [],
        samples: ["Update stuff"],
        suggestedType: "chore",
      },
    });
    expect(msg).toBe("Update pricing table");
  });

  it("parses conventional subjects including breaking bang", () => {
    const parsed = parseConventionalSubject("feat(api)!: rename endpoint");
    expect(parsed).toEqual({
      type: "feat",
      scope: "api",
      breaking: true,
      subject: "rename endpoint",
    });
  });
});
