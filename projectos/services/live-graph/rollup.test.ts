import { describe, expect, it } from "vitest";

import type { AgentRunEvent } from "../../contracts/events.js";
import {
  applyAgentRunEventToOverlay,
  emptyExecutionOverlay,
  rebuildExecutionOverlay,
  setAgentMetaOnOverlay,
  settlePendingToolPolicyApprovals,
  summarizeNodeLiveActivity,
} from "./overlay.js";
import { deriveExecutionEdges, focusNodeIdSet } from "./edges.js";
import {
  buildNodeHierarchy,
  detectOverlayConflicts,
  listActiveRunSummaries,
  listSubtreePlannedPaths,
  mergeExecutionOverlays,
  rollupExecutionEdgesToVisible,
  summarizeNodeLiveActivityRolledUp,
} from "./rollup.js";

const FILE_INDEX = [
  { path: "lib/auth.ts", nodeIds: ["code_auth"] },
  { path: "lib/session.ts", nodeIds: ["code_session"] },
  { path: "app/login/page.tsx", nodeIds: ["code_login"] },
];

const HIERARCHY_NODES = [
  { id: "sys_app", parentId: null },
  { id: "ctr_web", parentId: "sys_app" },
  { id: "ctr_api", parentId: "sys_app" },
  { id: "cmp_auth", parentId: "ctr_api" },
  { id: "cmp_login", parentId: "ctr_web" },
  { id: "code_auth", parentId: "cmp_auth" },
  { id: "code_session", parentId: "cmp_auth" },
  { id: "code_login", parentId: "cmp_login" },
];

function evt(partial: {
  type: AgentRunEvent["type"];
  eventId: string;
  timestamp: string;
  runId?: string;
  phaseId?: string;
  payload?: unknown;
}): AgentRunEvent {
  return { runId: "run_1", ...partial } as unknown as AgentRunEvent;
}

describe("Live Graph roll-up and hierarchy projection", () => {
  it("rolls up descendant node activities to container and system levels", () => {
    const hierarchy = buildNodeHierarchy(HIERARCHY_NODES);
    const overlay = rebuildExecutionOverlay(
      [
        evt({
          type: "diff_proposed",
          eventId: "d1",
          timestamp: "2026-10-20T01:00:00.000Z",
          payload: {
            files: [
              { path: "lib/auth.ts", operation: "modify" },
              { path: "lib/session.ts", operation: "modify" },
            ],
          },
        }),
        evt({
          type: "apply_result",
          eventId: "a1",
          timestamp: "2026-10-20T01:00:02.000Z",
          payload: { filesWritten: ["lib/auth.ts"], outcome: "applied" },
        }),
      ],
      FILE_INDEX,
    )!;

    const apiSummary = summarizeNodeLiveActivityRolledUp(
      overlay,
      "ctr_api",
      hierarchy,
    )!;
    expect(apiSummary.isRolledUp).toBe(true);
    expect(apiSummary.primaryKind).toBe("editing");
    expect(apiSummary.primaryStatus).toBe("running");
    expect(apiSummary.completedEditCount).toBe(1);
    expect(apiSummary.totalEditCount).toBe(2);
    expect(apiSummary.rolledUpFileCount).toBe(2);

    const sysSummary = summarizeNodeLiveActivityRolledUp(
      overlay,
      "sys_app",
      hierarchy,
    )!;
    expect(sysSummary.totalEditCount).toBe(2);
    expect(summarizeNodeLiveActivityRolledUp(overlay, "ctr_web", hierarchy)).toBeNull();
  });

  it("rolls up execution edges to nearest visible ancestors and drops internal self-loops", () => {
    const hierarchy = buildNodeHierarchy(HIERARCHY_NODES);
    const overlay = rebuildExecutionOverlay(
      [
        evt({
          type: "file_read",
          eventId: "r1",
          timestamp: "2026-10-20T01:00:00.000Z",
          payload: { path: "lib/auth.ts", byteLength: 10, status: "ok" },
        }),
        evt({
          type: "file_read",
          eventId: "r2",
          timestamp: "2026-10-20T01:00:01.000Z",
          payload: { path: "lib/session.ts", byteLength: 10, status: "ok" },
        }),
        evt({
          type: "diff_proposed",
          eventId: "d1",
          timestamp: "2026-10-20T01:00:02.000Z",
          payload: {
            files: [{ path: "app/login/page.tsx", operation: "modify" }],
          },
        }),
        evt({
          type: "diff_proposed",
          eventId: "d2",
          timestamp: "2026-10-20T01:00:03.000Z",
          payload: {
            files: [{ path: "lib/auth.ts", operation: "modify" }],
          },
        }),
      ],
      FILE_INDEX,
    )!;

    const rawEdges = deriveExecutionEdges(overlay, { currentTaskOnly: false });
    const visibleContainers = new Set(["ctr_api", "ctr_web"]);
    const rolled = rollupExecutionEdgesToVisible(
      rawEdges,
      visibleContainers,
      hierarchy,
    );

    // auth & session -> login collapses to single ctr_api -> ctr_web edge;
    // session -> auth collapses into ctr_api self-loop and is dropped.
    expect(rolled).toHaveLength(1);
    expect(rolled[0]?.sourceNodeId).toBe("ctr_api");
    expect(rolled[0]?.targetNodeId).toBe("ctr_web");
  });
});

describe("Multi-overlay merge, conflict detection, and HUD summaries", () => {
  it("merges independent root overlays with unique agent labels and detects write-write conflict", () => {
    const ov1 = setAgentMetaOnOverlay(
      applyAgentRunEventToOverlay(
        emptyExecutionOverlay("run_a", "2026-10-20T01:00:00.000Z"),
        evt({
          runId: "run_a",
          type: "diff_proposed",
          eventId: "a_d1",
          timestamp: "2026-10-20T01:00:01.000Z",
          payload: { files: [{ path: "lib/auth.ts", operation: "modify" }] },
        }),
        FILE_INDEX,
      ),
      "run_a",
      { title: "Fix login timeout" },
    );

    const ov2 = applyAgentRunEventToOverlay(
      emptyExecutionOverlay("run_b", "2026-10-20T01:00:02.000Z"),
      evt({
        runId: "run_b",
        type: "diff_proposed",
        eventId: "b_d1",
        timestamp: "2026-10-20T01:00:03.000Z",
        payload: { files: [{ path: "lib/auth.ts", operation: "modify" }] },
      }),
      FILE_INDEX,
    );

    const merged = mergeExecutionOverlays([ov1, ov2])!;
    expect(merged.runIds).toEqual(expect.arrayContaining(["run_a", "run_b"]));
    expect(merged.agentLabelByRunId.run_a).not.toBe(merged.agentLabelByRunId.run_b);

    const conflicts = detectOverlayConflicts(merged);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.kind).toBe("write_write");
    expect(conflicts[0]?.nodeId).toBe("code_auth");

    const summary = summarizeNodeLiveActivity(merged, "code_auth")!;
    expect(summary.hasConflict).toBe(true);
    expect(summary.conflictKind).toBe("write_write");

    const hudRuns = listActiveRunSummaries(merged);
    expect(hudRuns).toHaveLength(2);
    expect(hudRuns.every((r) => r.hasConflict)).toBe(true);
    expect(hudRuns.find((r) => r.runId === "run_a")?.title).toBe("Fix login timeout");

    // Focus by runId isolates that agent's nodes.
    expect(focusNodeIdSet(merged, null, "run_a").has("code_auth")).toBe(true);
    expect(focusNodeIdSet(merged, null, "run_unknown").size).toBe(0);
  });

  it("tracks plan_created scope, attaches verification_result to edited nodes, and settles tool-policy approvals", () => {
    const hierarchy = buildNodeHierarchy(HIERARCHY_NODES);
    let overlay = rebuildExecutionOverlay(
      [
        evt({
          type: "plan_created",
          eventId: "p1",
          timestamp: "2026-10-20T01:00:00.000Z",
          payload: {
            plan: {
              objective: "Update auth & login",
              tasks: [
                { taskId: "t1", filePath: "lib/auth.ts" },
                { taskId: "t2", filePath: "app/login/page.tsx" },
              ],
            },
          },
        }),
        evt({
          type: "diff_proposed",
          eventId: "d1",
          timestamp: "2026-10-20T01:00:01.000Z",
          payload: { files: [{ path: "lib/auth.ts", operation: "modify" }] },
        }),
        evt({
          type: "apply_result",
          eventId: "a1",
          timestamp: "2026-10-20T01:00:02.000Z",
          payload: { filesWritten: ["lib/auth.ts"], outcome: "applied" },
        }),
        evt({
          type: "verification_result",
          eventId: "v1",
          timestamp: "2026-10-20T01:00:03.000Z",
          payload: { status: "passed", command: "vitest", summary: "ok" },
        }),
        evt({
          type: "tool_policy_decision",
          eventId: "tp1",
          timestamp: "2026-10-20T01:00:04.000Z",
          payload: { tool: "shell:rm", decision: "ask", reason: "destructive" },
        }),
      ],
      FILE_INDEX,
    )!;

    // Only login/page.tsx remains pending planned.
    expect(listSubtreePlannedPaths(overlay, "sys_app", hierarchy)).toEqual([
      "app/login/page.tsx",
    ]);

    // verification_result attached directly to edited node code_auth (not unmapped).
    const authSummary = summarizeNodeLiveActivity(overlay, "code_auth")!;
    expect(authSummary.verificationStatus).toBe("passed");
    expect(authSummary.phase).toBe("done");

    // Settle tool policy approval.
    overlay = settlePendingToolPolicyApprovals(overlay, "complete");
    expect(
      Object.values(overlay.activitiesById).some(
        (a) => a.kind === "needs_approval" && a.status === "running",
      ),
    ).toBe(false);
  });

  it("supports toggling includeReadContext in deriveExecutionEdges", () => {
    const overlay = rebuildExecutionOverlay(
      [
        evt({
          type: "file_read",
          eventId: "r1",
          timestamp: "2026-10-20T01:00:00.000Z",
          payload: { path: "lib/auth.ts", byteLength: 1, status: "ok" },
        }),
        evt({
          type: "diff_proposed",
          eventId: "d1",
          timestamp: "2026-10-20T01:00:01.000Z",
          payload: { files: [{ path: "app/login/page.tsx", operation: "modify" }] },
        }),
      ],
      FILE_INDEX,
    )!;

    expect(
      deriveExecutionEdges(overlay, { includeReadContext: false }).some(
        (e) => e.kind === "read_context",
      ),
    ).toBe(false);
    expect(
      deriveExecutionEdges(overlay, { includeReadContext: true }).some(
        (e) => e.kind === "read_context",
      ),
    ).toBe(true);
  });
});
