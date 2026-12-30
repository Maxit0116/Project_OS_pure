import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { RunDecision } from "../../contracts/run-state.js";
import { DurableRunStateStore } from "./durable-run-state.js";
import {
  beginDecisionSubmit,
  completeDecisionAnswer,
  expireDecision,
  expirePendingDecisions,
  listRestoredPendingDecisions,
  resolveDecisionIdempotent,
} from "./decision-lifecycle.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function store(): DurableRunStateStore {
  const root = mkdtempSync(join(tmpdir(), "decision-lifecycle-"));
  roots.push(root);
  return new DurableRunStateStore(join(root, ".projectos"));
}

function pending(overrides: Partial<RunDecision> = {}): RunDecision {
  return {
    version: "0.1.0",
    id: "decision_1",
    projectId: "project_1",
    rootRunId: "run_root",
    runId: "run_1",
    kind: "clarification",
    question: "Continue?",
    options: [
      { id: "continue", label: "Continue" },
      { id: "stop", label: "Stop" },
    ],
    status: "pending",
    revision: 1,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("decision lifecycle four-state contract", () => {
  it("moves pending → submitting → resolved and rejects a conflicting second answer", () => {
    const db = store();
    db.saveDecision(pending());
    const submitting = beginDecisionSubmit(db, "decision_1", 1);
    expect(submitting).toMatchObject({ status: "submitting", revision: 1 });
    expect(beginDecisionSubmit(db, "decision_1", 1).status).toBe("submitting");

    const resolved = completeDecisionAnswer(
      db,
      "decision_1",
      1,
      { optionId: "continue" },
      "resolved",
    );
    expect(resolved).toMatchObject({
      status: "resolved",
      revision: 2,
      answer: { optionId: "continue" },
    });
    expect(resolveDecisionIdempotent(db, "decision_1", 1, { optionId: "continue" }).status)
      .toBe("resolved");
    expect(() =>
      resolveDecisionIdempotent(db, "decision_1", 1, { optionId: "stop" }),
    ).toThrow(/no longer pending/);
  });

  it("expires open waits and surfaces restart-recovery count", () => {
    const db = store();
    db.saveDecision(pending({ id: "decision_a" }));
    db.saveDecision(pending({
      id: "decision_b",
      runId: "run_2",
      createdAt: new Date(Date.now() + 1000).toISOString(),
    }));
    beginDecisionSubmit(db, "decision_b", 1);

    const restored = listRestoredPendingDecisions(db, "run_root");
    expect(restored.count).toBe(2);
    expect(restored.decisions.map((decision) => decision.id)).toEqual([
      "decision_a",
      "decision_b",
    ]);
    expect(restored.decisions[1]?.status).toBe("submitting");

    expect(expirePendingDecisions(db, "run_root")).toBe(2);
    expect(db.loadDecision("decision_a")?.status).toBe("expired");
    expect(db.loadDecision("decision_b")?.status).toBe("expired");
    expect(listRestoredPendingDecisions(db, "run_root").count).toBe(0);
    expect(expireDecision(db, "decision_a")?.status).toBe("expired");
  });

  it("DurableRunStateStore.resolveDecision is idempotent through submitting", () => {
    const db = store();
    db.saveDecision(pending());
    const first = db.resolveDecision("decision_1", 1, { optionId: "continue" });
    expect(first.status).toBe("resolved");
    const second = db.resolveDecision("decision_1", 1, { optionId: "continue" });
    expect(second).toMatchObject({ status: "resolved", answer: { optionId: "continue" } });
    expect(db.supersedeDecision("decision_1")?.status).toBe("resolved");
  });
});
