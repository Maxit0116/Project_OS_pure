import { describe, expect, it } from "vitest";

import {
  SCOUT_BRIEF_MAX_TOKENS,
  SCOUT_READONLY_TOOLS,
  assertScoutReadOnlyTool,
  dedupeScoutFiles,
  estimateTokens,
  isScoutReadOnlyTool,
  isScoutWriteTool,
  runParallelScouts,
  synthesizeScoutBrief,
  type ScoutFinding,
  type ScoutSlice,
} from "../scout-subagent.js";
import { WorktreeOrchestratorError } from "../git-utils.js";

const slices: ScoutSlice[] = [
  {
    id: "auth",
    question: "Where is session auth handled?",
    pathPrefixes: ["src/auth"],
  },
  {
    id: "api",
    question: "Which routes mutate users?",
    pathPrefixes: ["src/api"],
  },
  {
    id: "db",
    question: "How are user rows persisted?",
    pathPrefixes: ["src/db"],
  },
];

function finding(
  scoutId: string,
  files: ScoutFinding["files"],
  extra: Partial<ScoutFinding> = {},
): ScoutFinding {
  return {
    scoutId,
    files,
    symbols: extra.symbols ?? [],
    notes: extra.notes ?? [`notes for ${scoutId}`],
    tokensUsed: extra.tokensUsed ?? 100,
    durationMs: extra.durationMs ?? 5,
    ...extra,
  };
}

describe("scout read-only allowlist", () => {
  it("allows only the strict read-only tool set", () => {
    for (const tool of SCOUT_READONLY_TOOLS) {
      expect(isScoutReadOnlyTool(tool)).toBe(true);
      expect(() => assertScoutReadOnlyTool(tool)).not.toThrow();
    }
    expect(isScoutWriteTool("edit_file")).toBe(true);
    expect(isScoutWriteTool("bash")).toBe(true);
    expect(() => assertScoutReadOnlyTool("edit_file")).toThrow(
      WorktreeOrchestratorError,
    );
    expect(() => assertScoutReadOnlyTool("run_shell")).toThrow(
      WorktreeOrchestratorError,
    );
  });
});

describe("dedupe + brief synthesis", () => {
  it("deduplicates overlapping file references across scouts", () => {
    const files = dedupeScoutFiles([
      finding("auth", [
        { path: "src/auth/session.ts", role: "entrypoint" },
        { path: "src/auth/session.ts", role: "entrypoint", note: "cookie" },
      ]),
      finding("api", [
        { path: "src/auth/session.ts", role: "imported", note: "from api" },
        { path: "src/api/users.ts", role: "route" },
      ]),
    ]);
    const session = files.find((f) => f.path === "src/auth/session.ts");
    expect(session).toBeTruthy();
    expect(session!.scoutIds.sort()).toEqual(["api", "auth"]);
    expect(session!.roles.sort()).toEqual(["entrypoint", "imported"]);
    expect(files.filter((f) => f.path === "src/auth/session.ts")).toHaveLength(1);
  });

  it("synthesizes a structured brief within the 1200-token budget", () => {
    const manyFiles = Array.from({ length: 80 }, (_, i) => ({
      path: `src/pkg/file-${i}.ts`,
      role: "relevant",
      note: `detail-${i}-${"x".repeat(40)}`,
    }));
    const findings = [
      finding("auth", manyFiles.slice(0, 30), {
        symbols: Array.from({ length: 40 }, (_, i) => `SymAuth${i}`),
        notes: ["auth notes ".repeat(20)],
      }),
      finding("api", manyFiles.slice(25, 55), {
        symbols: Array.from({ length: 40 }, (_, i) => `SymApi${i}`),
        notes: ["api notes ".repeat(20)],
      }),
      finding("db", manyFiles.slice(50), {
        symbols: Array.from({ length: 40 }, (_, i) => `SymDb${i}`),
        notes: ["db notes ".repeat(20)],
      }),
    ];
    const brief = synthesizeScoutBrief(slices, findings, SCOUT_BRIEF_MAX_TOKENS);
    expect(brief.tokenEstimate).toBeLessThanOrEqual(SCOUT_BRIEF_MAX_TOKENS);
    expect(estimateTokens(brief.text)).toBeLessThanOrEqual(SCOUT_BRIEF_MAX_TOKENS);
    expect(brief.text).toContain("# Scout Brief");
    expect(brief.text).toContain("## Files");
    expect(brief.scoutCount).toBe(3);
  });
});

describe("runParallelScouts", () => {
  it("dispatches scouts in parallel across disjoint slices", async () => {
    const started: number[] = [];
    const brief = await runParallelScouts({
      repoRoot: "/tmp/repo",
      slices,
      maxTokensPerScout: 500,
      maxWallClockMsPerScout: 5_000,
      runScout: async (ctx) => {
        started.push(Date.now());
        expect(ctx.allowlist).toEqual(SCOUT_READONLY_TOOLS);
        ctx.assertReadOnlyTool("grep");
        expect(() => ctx.assertReadOnlyTool("edit_file")).toThrow();
        // Overlap briefly so parallel scheduling is observable.
        await new Promise((r) => setTimeout(r, 40));
        return finding(ctx.slice.id, [
          {
            path: `${ctx.slice.pathPrefixes[0]}/main.ts`,
            role: "focus",
          },
        ], {
          symbols: [`${ctx.slice.id}Main`],
          notes: [ctx.slice.question],
          tokensUsed: 120,
        });
      },
    });

    expect(brief.scoutCount).toBe(3);
    expect(brief.files.length).toBeGreaterThanOrEqual(3);
    expect(brief.symbols).toEqual(
      expect.arrayContaining(["apiMain", "authMain", "dbMain"]),
    );
    expect(brief.tokenEstimate).toBeLessThanOrEqual(SCOUT_BRIEF_MAX_TOKENS);
    // All three should have started before the first could finish (40ms sleep).
    expect(started.length).toBe(3);
    const spread = Math.max(...started) - Math.min(...started);
    expect(spread).toBeLessThan(40);
  });

  it("rejects overlapping exact path prefixes and too few slices", async () => {
    await expect(
      runParallelScouts({
        repoRoot: "/tmp/repo",
        slices: [slices[0]!],
        runScout: async () => finding("x", []),
      }),
    ).rejects.toBeInstanceOf(WorktreeOrchestratorError);

    await expect(
      runParallelScouts({
        repoRoot: "/tmp/repo",
        slices: [
          slices[0]!,
          { ...slices[1]!, pathPrefixes: ["src/auth"] },
        ],
        runScout: async () => finding("x", []),
      }),
    ).rejects.toMatchObject({ code: "scout_slice_overlap" });
  });

  it("respects per-scout wall-clock budget via abort", async () => {
    const brief = await runParallelScouts({
      repoRoot: "/tmp/repo",
      slices: slices.slice(0, 2),
      maxWallClockMsPerScout: 30,
      runScout: async (ctx) => {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => resolve(), 500);
          ctx.signal.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              reject(new Error("aborted"));
            },
            { once: true },
          );
        });
        return finding(ctx.slice.id, []);
      },
    });
    expect(brief.scoutCount).toBe(2);
    expect(brief.answers.every((a) => a.summary.includes("scout_failed") || a.summary.includes("aborted") || a.summary.includes("(no findings)") || a.summary.includes("notes"))).toBe(true);
    // At least one scout should have recorded an error / truncation path.
    expect(brief.truncated || brief.answers.some((a) => /fail|abort/i.test(a.summary))).toBe(
      true,
    );
  });
});
