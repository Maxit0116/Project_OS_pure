import { describe, expect, it } from "vitest";

import { buildWorktreeOverlay, parseUnifiedDiffPaths } from "./external.js";
import {
  applyAgentRunEventToOverlay,
  emptyExecutionOverlay,
  summarizeNodeLiveActivity,
} from "./overlay.js";
import { detectOverlayConflicts, mergeExecutionOverlays } from "./rollup.js";

const FILE_INDEX = [
  { path: "lib/auth.ts", nodeIds: ["code_auth"] },
  { path: "lib/new.ts", nodeIds: ["code_new"] },
];

const SAMPLE_DIFF = [
  "diff --git a/lib/auth.ts b/lib/auth.ts",
  "index 1111111..2222222 100644",
  "--- a/lib/auth.ts",
  "+++ b/lib/auth.ts",
  "@@ -1 +1 @@",
  "-old",
  "+new",
  "diff --git a/lib/new.ts b/lib/new.ts",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/lib/new.ts",
  "@@ -0,0 +1 @@",
  "+export const x = 1;",
  "diff --git a/lib/old.ts b/lib/old.ts",
  "deleted file mode 100644",
  "--- a/lib/old.ts",
  "+++ /dev/null",
  "@@ -1 +0,0 @@",
  "-gone",
].join("\n");

describe("external worktree overlay ingestion", () => {
  it("parses modify, create, and delete entries from unified diff", () => {
    expect(parseUnifiedDiffPaths(SAMPLE_DIFF)).toEqual([
      { path: "lib/auth.ts", operation: "modify" },
      { path: "lib/new.ts", operation: "create" },
      { path: "lib/old.ts", operation: "delete" },
    ]);
    expect(parseUnifiedDiffPaths("")).toEqual([]);
  });

  it("builds a worktree overlay that participates in conflict detection with in-app runs", () => {
    const wtOverlay = buildWorktreeOverlay(
      {
        id: "wt_1",
        branch: "agent/fix-auth",
        createdAt: "2026-10-20T01:00:00.000Z",
      },
      SAMPLE_DIFF,
      FILE_INDEX,
      "2026-10-20T01:05:00.000Z",
    )!;

    expect(wtOverlay.runId).toBe("worktree:wt_1");
    expect(wtOverlay.agentMetaByRunId?.["worktree:wt_1"]?.label).toBe("wt:fix-auth");

    const appOverlay = applyAgentRunEventToOverlay(
      emptyExecutionOverlay("run_app", "2026-10-20T01:01:00.000Z"),
      {
        eventId: "e1",
        runId: "run_app",
        timestamp: "2026-10-20T01:02:00.000Z",
        type: "diff_proposed",
        payload: { files: [{ path: "lib/auth.ts", operation: "modify" }] },
      },
      FILE_INDEX,
    );

    const merged = mergeExecutionOverlays([appOverlay, wtOverlay])!;
    const conflicts = detectOverlayConflicts(merged);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.kind).toBe("write_write");
    expect(conflicts[0]?.nodeId).toBe("code_auth");
  });

  it("marks running_tests while verify step is running and settles on verification_result", () => {
    let overlay = applyAgentRunEventToOverlay(
      emptyExecutionOverlay("run_1", "2026-10-20T01:00:00.000Z"),
      {
        eventId: "e1",
        runId: "run_1",
        timestamp: "2026-10-20T01:00:01.000Z",
        type: "diff_proposed",
        payload: { files: [{ path: "lib/auth.ts", operation: "modify" }] },
      },
      FILE_INDEX,
    );
    overlay = applyAgentRunEventToOverlay(
      overlay,
      {
        eventId: "e2",
        runId: "run_1",
        timestamp: "2026-10-20T01:00:02.000Z",
        type: "apply_result",
        payload: { filesWritten: ["lib/auth.ts"], outcome: "applied" },
      },
      FILE_INDEX,
    );
    overlay = applyAgentRunEventToOverlay(
      overlay,
      {
        eventId: "e3",
        runId: "run_1",
        timestamp: "2026-10-20T01:00:03.000Z",
        type: "step_started",
        step: {
          id: "step_v",
          label: "Run vitest",
          kind: "verify",
          status: "running",
          relatedNodeIds: [],
          relatedFiles: [],
        },
      },
      FILE_INDEX,
    );

    expect(summarizeNodeLiveActivity(overlay, "code_auth")?.primaryKind).toBe("running_tests");
    expect(summarizeNodeLiveActivity(overlay, "code_auth")?.primaryStatus).toBe("running");

    overlay = applyAgentRunEventToOverlay(
      overlay,
      {
        eventId: "e4",
        runId: "run_1",
        timestamp: "2026-10-20T01:00:05.000Z",
        type: "step_completed",
        step: {
          id: "step_v",
          label: "Run vitest",
          kind: "verify",
          status: "complete",
          relatedNodeIds: [],
          relatedFiles: [],
        },
      },
      FILE_INDEX,
    );

    expect(summarizeNodeLiveActivity(overlay, "code_auth")?.activeCount).toBe(0);
  });
});
