import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  acceptLoopGraphEditOffer,
  cancelLoopGoalClarification,
  confirmLoopGoalContext,
  createLoopGraph,
  dismissLoopGraphEditOffer,
  sendLoopAuthoringTurn,
  undoLoopDraft,
  answerLoopGoalClarification,
  upsertLoopGraph,
} from "./loop-graph-service.js";

describe("loop goal authoring + edit orchestration", () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function tempRoot(): string {
    const root = mkdtempSync(join(tmpdir(), "loop-authoring-"));
    roots.push(root);
    return root;
  }

  it("Ask → clarify → confirm → offer → skeleton → undo", () => {
    const root = tempRoot();
    let doc = createLoopGraph(root, "proj", "Login");
    doc = sendLoopAuthoringTurn(root, doc.id, {
      mode: "ask",
      text: "Ship login",
    });
    expect(doc.draftGoalContext?.goal).toContain("Ship login");
    expect(doc.draftGoalContext?.openQuestions.length).toBeGreaterThan(0);
    expect(doc.draft.nodes).toHaveLength(0);

    const answers = (doc.draftGoalContext?.openQuestions ?? []).map((q) => ({
      questionId: q.id,
      answer: q.options?.[0] ?? "Manual review OK",
    }));
    doc = answerLoopGoalClarification(root, doc.id, answers);
    expect(doc.draftGoalContext?.openQuestions.every((q) => q.answer)).toBe(true);

    doc = confirmLoopGoalContext(root, doc.id);
    expect(doc.confirmedGoalContext?.status).toBe("confirmed");
    expect(doc.pendingGraphEditOffer).toBeTruthy();
    expect(doc.draft.graphPrompt).toContain("Ship login");

    doc = acceptLoopGraphEditOffer(root, doc.id);
    expect(doc.draft.nodes.length).toBeGreaterThanOrEqual(2);
    expect(doc.pendingGraphEditOffer).toBeUndefined();
    expect(doc.draftHistory.length).toBe(1);

    const nodeCount = doc.draft.nodes.length;
    doc = undoLoopDraft(root, doc.id);
    expect(doc.draft.nodes).toHaveLength(0);
    expect(doc.draftHistory).toHaveLength(0);
    expect(nodeCount).toBeGreaterThan(0);
  });

  it("cancels clarifying questions and rolls back the Ask turn", () => {
    const root = tempRoot();
    let doc = createLoopGraph(root, "proj", "Cancel clarify");
    doc = sendLoopAuthoringTurn(root, doc.id, {
      mode: "ask",
      text: "Ship login",
    });
    expect(doc.draftGoalContext?.openQuestions.some((q) => !q.answer)).toBe(true);
    expect(doc.authoringThread.length).toBeGreaterThanOrEqual(2);

    doc = cancelLoopGoalClarification(root, doc.id);
    expect(doc.draftGoalContext).toBeUndefined();
    expect(doc.authoringThread).toHaveLength(0);
    expect(doc.authoringTrace.status).toBe("idle");
  });

  it("dismisses graph edit offer without changing the draft", () => {
    const root = tempRoot();
    let doc = createLoopGraph(root, "proj", "X");
    doc = sendLoopAuthoringTurn(root, doc.id, {
      mode: "ask",
      text: "Implement OAuth with constraint: No schema change and done when: Tests pass",
    });
    // Long enough + keywords may skip clarification — answer if present
    if (doc.draftGoalContext?.openQuestions.some((q) => !q.answer)) {
      doc = answerLoopGoalClarification(
        root,
        doc.id,
        doc.draftGoalContext.openQuestions.map((q) => ({
          questionId: q.id,
          answer: "ok",
        })),
      );
    }
    doc = confirmLoopGoalContext(root, doc.id);
    doc = dismissLoopGraphEditOffer(root, doc.id);
    expect(doc.pendingGraphEditOffer).toBeUndefined();
    expect(doc.draft.nodes).toHaveLength(0);
  });

  it("Edit mode proposes a patch, applies on accept, and supports undo", () => {
    const root = tempRoot();
    let doc = createLoopGraph(root, "proj", "Edit");
    doc = sendLoopAuthoringTurn(root, doc.id, {
      mode: "edit",
      text: "Create a skeleton for shipping login",
    });
    expect(doc.draft.nodes).toHaveLength(0);
    expect(doc.pendingGraphEditOffer?.proposedDraft?.nodes.length).toBeGreaterThanOrEqual(
      2,
    );
    doc = acceptLoopGraphEditOffer(root, doc.id);
    expect(doc.draft.nodes.length).toBeGreaterThanOrEqual(2);
    expect(doc.pendingGraphEditOffer).toBeUndefined();
    const afterSkeleton = doc.draft.nodes.length;

    doc = sendLoopAuthoringTurn(root, doc.id, {
      mode: "edit",
      text: "add verify",
    });
    expect(doc.draft.nodes).toHaveLength(afterSkeleton);
    expect(doc.pendingGraphEditOffer?.proposedDraft?.nodes.length).toBeGreaterThan(
      afterSkeleton,
    );
    doc = acceptLoopGraphEditOffer(root, doc.id);
    expect(doc.draft.nodes.length).toBeGreaterThan(afterSkeleton);
    doc = undoLoopDraft(root, doc.id);
    expect(doc.draft.nodes).toHaveLength(afterSkeleton);
  });

  it("gold: selected node done-when patch offers a node change, not a new node", () => {
    const root = tempRoot();
    let doc = createLoopGraph(root, "proj", "Gold node");
    doc = upsertLoopGraph(root, {
      ...doc,
      composerMode: "edit",
      draft: {
        revision: 1,
        graphPrompt: "Ship login",
        nodes: [
          {
            id: "n_impl",
            title: "Implement",
            prompt: "Build login",
            role: "implement",
            position: { x: 80, y: 120 },
          },
        ],
        edges: [],
      },
    });
    doc = sendLoopAuthoringTurn(root, doc.id, {
      mode: "edit",
      text: "把完成标准改成测试通过",
      selectedNodeId: "n_impl",
    });
    expect(doc.draft.nodes).toHaveLength(1);
    expect(doc.pendingGraphEditOffer?.proposedDraft?.nodes).toHaveLength(1);
    const patched = doc.pendingGraphEditOffer?.proposedDraft?.nodes[0];
    expect(patched?.id).toBe("n_impl");
    expect(patched?.prompt).toMatch(/测试通过/);
  });

  it("gold: topology rewire in rules mode clarifies or fails without mutating", () => {
    const root = tempRoot();
    let doc = createLoopGraph(root, "proj", "Gold topo");
    doc = upsertLoopGraph(root, {
      ...doc,
      composerMode: "edit",
      draft: {
        revision: 1,
        graphPrompt: "A B C",
        nodes: [
          { id: "a", title: "A", prompt: "A", position: { x: 0, y: 0 } },
          { id: "b", title: "B", prompt: "B", position: { x: 80, y: 0 } },
          { id: "c", title: "C", prompt: "C", position: { x: 160, y: 0 } },
        ],
        edges: [
          {
            id: "e_ab",
            source: "a",
            target: "b",
            kind: "depends",
            prompt: "A to B",
          },
        ],
      },
    });
    doc = sendLoopAuthoringTurn(root, doc.id, {
      mode: "edit",
      text: "删掉 A 到 B 的连线，改接到 C",
    });
    expect(doc.pendingGraphEditOffer).toBeUndefined();
    expect(doc.draft.edges).toHaveLength(1);
    expect(doc.draft.edges[0]?.target).toBe("b");
    expect(doc.authoringThread.at(-1)?.content).toMatch(/cannot|Rules mode/i);
  });

  it("gold: Discuss done-when question writes an answer into the authoring thread", () => {
    const root = tempRoot();
    let doc = createLoopGraph(root, "proj", "Gold discuss");
    doc = upsertLoopGraph(root, {
      ...doc,
      composerMode: "ask",
      confirmedGoalContext: {
        goal: "Ship login",
        constraints: [],
        doneWhen: ["测试通过"],
        outOfScope: [],
        openQuestions: [],
        status: "confirmed",
        revision: 2,
        updatedAt: "2026-01-01T00:00:00.000Z",
        sourceThreadLength: 1,
      },
    });
    doc = sendLoopAuthoringTurn(root, doc.id, {
      mode: "ask",
      text: "这个流程的完成条件是什么？",
    });
    expect(doc.authoringThread.at(-1)?.role).toBe("assistant");
    expect(doc.authoringThread.at(-1)?.content).toMatch(/测试通过/);
    expect(doc.draftGoalContext?.openQuestions ?? []).toHaveLength(0);
  });

  it("does not persist a one-shot authoring mode over the stored composer mode", () => {
    const root = tempRoot();
    let doc = createLoopGraph(root, "proj", "Mode keep");
    expect(doc.composerMode).toBe("ask");
    doc = sendLoopAuthoringTurn(root, doc.id, {
      mode: "edit",
      text: "Create a skeleton for shipping login",
    });
    expect(doc.composerMode).toBe("ask");
    expect(doc.pendingGraphEditOffer?.proposedDraft?.nodes.length).toBeGreaterThan(0);
  });
});
