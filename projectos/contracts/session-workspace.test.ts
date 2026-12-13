import { describe, expect, it } from "vitest";

import type { ChatSessionHead, ChatSessionRecord } from "./chat-session.js";
import {
  applySessionWorkspaceMutation,
  applySessionWorkspacePlan,
  buildSessionWorkspaceCanvas,
  buildSessionWorkspacePlan,
  refineSessionWorkspacePlanForAffinityMode,
  emptySessionWorkspaceDoc,
  inheritForkIntoWorkspace,
  mergeSessionWorkspaceDocs,
  normalizeSessionWorkspaceMaxNestDepth,
  repairSessionWorkspaceDoc,
  summarizeSessionWorkspace,
  validateSessionWorkspaceDoc,
} from "./session-workspace.js";

const now = "2026-12-12T00:00:00.000Z";

function head(
  partial: Partial<ChatSessionHead> & Pick<ChatSessionHead, "id">,
): ChatSessionHead {
  return {
    title: partial.title ?? partial.id,
    createdAt: now,
    lastUpdatedAt: now,
    chatMode: "change",
    isArchived: false,
    status: "idle",
    classification: "topic",
    graphId: "g1",
    ...partial,
  };
}

function record(partial: Partial<ChatSessionHead> & Pick<ChatSessionHead, "id">): ChatSessionRecord {
  return {
    version: "0.1.0",
    head: head(partial),
    messages: [
      {
        id: `${partial.id}_m1`,
        role: "user",
        content: partial.responsibility ?? partial.title ?? partial.id,
        timestamp: now,
      },
    ],
  };
}

describe("session workspace contract", () => {
  it("falls back to default nest depth for invalid settings", () => {
    expect(normalizeSessionWorkspaceMaxNestDepth(5)).toBe(5);
    expect(normalizeSessionWorkspaceMaxNestDepth(9)).toBe(5);
    expect(normalizeSessionWorkspaceMaxNestDepth(0)).toBe(5);
  });

  it("creates a workspace and keeps single membership", () => {
    const heads = [head({ id: "a" }), head({ id: "b" }), head({ id: "c" })];
    let doc = emptySessionWorkspaceDoc("g1");
    doc = applySessionWorkspaceMutation(
      doc,
      { op: "create", title: "Auth", sessionIds: ["a", "b"] },
      heads,
      { now },
    );
    doc = applySessionWorkspaceMutation(
      doc,
      { op: "create", title: "Billing", sessionIds: ["b", "c"] },
      heads,
      { now },
    );
    expect(doc.workspaces).toHaveLength(2);
    expect(doc.workspaces[0]?.memberSessionIds).toEqual(["a"]);
    expect(doc.workspaces[1]?.memberSessionIds).toEqual(["b", "c"]);
    expect(validateSessionWorkspaceDoc(doc, heads, 5)).toEqual([]);
  });

  it("inherits fork membership and rejects nest past the depth cap", () => {
    const heads = [
      head({ id: "parent" }),
      head({ id: "child", parentSessionId: "parent" }),
    ];
    let doc = emptySessionWorkspaceDoc("g1");
    doc = applySessionWorkspaceMutation(
      doc,
      { op: "create", title: "Auth", sessionIds: ["parent"] },
      heads,
      { now },
    );
    doc = inheritForkIntoWorkspace(doc, "parent", "child", heads, { now });
    expect(doc.workspaces[0]?.memberSessionIds.sort()).toEqual(["child", "parent"]);

    const nestedHeads = [head({ id: "s1" })];
    let nested = emptySessionWorkspaceDoc("g1");
    nested = applySessionWorkspaceMutation(
      nested,
      { op: "create", title: "L1", sessionIds: [] },
      nestedHeads,
      { now, maxNestDepth: 2 },
    );
    nested = applySessionWorkspaceMutation(
      nested,
      {
        op: "create",
        title: "L2",
        sessionIds: [],
        parentWorkspaceId: nested.workspaces[0]!.id,
      },
      nestedHeads,
      { now, maxNestDepth: 2 },
    );
    expect(() =>
      applySessionWorkspaceMutation(
        nested,
        {
          op: "create",
          title: "L3",
          sessionIds: [],
          parentWorkspaceId: nested.workspaces[1]!.id,
        },
        nestedHeads,
        { now, maxNestDepth: 2 },
      ),
    ).toThrow(/Nest depth exceeded/);
  });

  it("builds overview thumbnails and drill-in children", () => {
    const heads = [
      head({ id: "a", responsibility: "Auth tokens" }),
      head({ id: "loose", title: "Scratch" }),
    ];
    let doc = emptySessionWorkspaceDoc("g1");
    doc = applySessionWorkspaceMutation(
      doc,
      { op: "create", title: "Auth", sessionIds: ["a"] },
      heads,
      { now },
    );
    const overview = buildSessionWorkspaceCanvas(heads, doc, { graphTitle: "Main" });
    expect(overview.workspaces).toHaveLength(1);
    expect(overview.sessionIds).toEqual(["loose"]);
    const drilled = buildSessionWorkspaceCanvas(heads, doc, {
      focusWorkspaceId: doc.workspaces[0]!.id,
      graphTitle: "Main",
    });
    expect(drilled.workspaces).toHaveLength(0);
    expect(drilled.sessionIds).toEqual(["a"]);
    expect(drilled.breadcrumb.map((item) => item.title)).toEqual(["Main", "Auth"]);
    const summary = summarizeSessionWorkspace(doc, doc.workspaces[0]!.id, heads);
    expect(summary?.responsibility).toContain("Auth");
  });

  it("nominates clusters without mutating the source doc", () => {
    const records = [
      record({ id: "a", title: "Auth login", responsibility: "auth login" }),
      record({ id: "b", title: "Auth session", responsibility: "auth login" }),
    ];
    const doc = emptySessionWorkspaceDoc("g1");
    const plan = buildSessionWorkspacePlan(records, doc, { generatedAt: now });
    expect(plan.items.some((item) => item.action === "create")).toBe(true);
    expect(doc.workspaces).toHaveLength(0);
    const applied = applySessionWorkspacePlan(
      doc,
      plan,
      plan.items.filter((item) => item.defaultChecked).map((item) => item.id),
      records.map((item) => item.head),
      { now },
    );
    expect(applied.workspaces.length).toBeGreaterThan(0);
    const refined = refineSessionWorkspacePlanForAffinityMode(plan, "balanced");
    expect(
      refined.items
        .filter((item) => item.confidence === "medium")
        .every((item) => item.defaultChecked === false),
    ).toBe(true);
  });

  it("merges workspace docs onto the target graph", () => {
    const heads = [head({ id: "a", graphId: "g2" }), head({ id: "b", graphId: "g2" })];
    let fromDoc = emptySessionWorkspaceDoc("g1");
    fromDoc = applySessionWorkspaceMutation(
      fromDoc,
      { op: "create", title: "Auth", sessionIds: ["a"] },
      [head({ id: "a" })],
      { now },
    );
    const toDoc = emptySessionWorkspaceDoc("g2");
    const merged = mergeSessionWorkspaceDocs(fromDoc, toDoc, heads, { now });
    expect(merged.graphId).toBe("g2");
    expect(merged.workspaces).toHaveLength(1);
    expect(repairSessionWorkspaceDoc(merged, heads).workspaces[0]?.memberSessionIds).toEqual([
      "a",
    ]);
  });
});
