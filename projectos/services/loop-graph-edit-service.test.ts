import { describe, expect, it } from "vitest";

import { emptyIntentGraph } from "../contracts/loop-graph.js";
import { editLoopGraphHeuristic } from "./loop-graph-edit-service.js";

const selectedDraft = {
  revision: 1,
  graphPrompt: "Ship login",
  nodes: [
    {
      id: "n_impl",
      title: "Implement",
      prompt: "Build login",
      role: "implement" as const,
      position: { x: 80, y: 120 },
    },
    {
      id: "n_verify",
      title: "Verify",
      prompt: "Check login",
      role: "verify" as const,
      position: { x: 320, y: 120 },
    },
  ],
  edges: [
    {
      id: "e_ab",
      source: "n_impl",
      target: "n_verify",
      kind: "depends" as const,
      prompt: "Then verify",
    },
  ],
};

describe("editLoopGraphHeuristic rules-mode selection", () => {
  it("patches the selected node done-when instead of appending a node", () => {
    const result = editLoopGraphHeuristic({
      prompt: "把完成标准改成测试通过",
      draft: selectedDraft,
      selectedNodeId: "n_impl",
    });
    expect(result.outcome).toBe("propose");
    expect(result.draft.nodes).toHaveLength(selectedDraft.nodes.length);
    const patched = result.draft.nodes.find((node) => node.id === "n_impl");
    expect(patched?.prompt).toMatch(/测试通过/);
    expect(patched?.dutyItems?.[0]?.text).toMatch(/测试通过/);
    expect(result.draft.nodes.some((node) => node.id !== "n_impl" && node.id !== "n_verify")).toBe(
      false,
    );
  });

  it("uses focus over selectedNodeId when both are present", () => {
    const result = editLoopGraphHeuristic({
      prompt: "把完成标准改成测试通过",
      draft: selectedDraft,
      selectedNodeId: "n_verify",
      focus: { type: "node", id: "n_impl" },
    });
    expect(result.draft.nodes.find((node) => node.id === "n_impl")?.prompt).toMatch(
      /测试通过/,
    );
    expect(result.draft.nodes.find((node) => node.id === "n_verify")?.prompt).toBe(
      "Check login",
    );
  });

  it("patches only prompt/kind/branchKey on a selected edge", () => {
    const result = editLoopGraphHeuristic({
      prompt: "kind: feedback prompt: retry on failure",
      draft: selectedDraft,
      selectedEdgeId: "e_ab",
    });
    expect(result.outcome).toBe("propose");
    expect(result.draft.edges).toHaveLength(1);
    expect(result.draft.edges[0]?.kind).toBe("feedback");
    expect(result.draft.edges[0]?.prompt).toMatch(/retry on failure/);
    expect(result.draft.edges[0]?.source).toBe("n_impl");
    expect(result.draft.edges[0]?.target).toBe("n_verify");
    expect(result.draft.nodes).toHaveLength(2);
  });

  it("does not append a node for an arbitrary sentence on a nonempty graph", () => {
    const result = editLoopGraphHeuristic({
      prompt: "Please make the login flow nicer somehow",
      draft: selectedDraft,
    });
    expect(result.outcome).toBe("clarify");
    expect(result.draft.nodes).toHaveLength(selectedDraft.nodes.length);
    expect(result.draft.edges).toHaveLength(selectedDraft.edges.length);
    expect(result.summary).not.toMatch(/Appended a task node/i);
  });

  it("clarifies or fails topology rewires in rules mode", () => {
    const result = editLoopGraphHeuristic({
      prompt: "删掉 A 到 B 的连线，改接到 C",
      draft: selectedDraft,
    });
    expect(["clarify", "fail"]).toContain(result.outcome);
    expect(result.draft.nodes).toHaveLength(2);
    expect(result.draft.edges).toHaveLength(1);
    expect(result.draft.edges[0]?.id).toBe("e_ab");
  });

  it("creates a coarse skeleton on an empty graph and says so", () => {
    const result = editLoopGraphHeuristic({
      prompt: "Create a skeleton for shipping login",
      draft: emptyIntentGraph(0),
    });
    expect(result.outcome).toBe("propose");
    expect(result.draft.nodes.length).toBeGreaterThanOrEqual(2);
    expect(result.summary).toMatch(/coarse/i);
    expect(result.summary).toMatch(/not a full workflow/i);
  });
});
