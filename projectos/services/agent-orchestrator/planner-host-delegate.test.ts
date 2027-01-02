import { describe, expect, it } from "vitest";

import type { HierarchyDelegationPlan } from "../../contracts/hierarchy-delegation.js";
import { createScopedHarnessHost } from "../harness/executor-adapter.js";
import {
  authorizePlannerDelegate,
  buildPlannerExecutorTask,
} from "./planner-host-delegate.js";

const hierarchyPlan: HierarchyDelegationPlan = {
  version: "0.2.0",
  planId: "plan_1",
  projectId: "proj_1",
  parentRunId: "run_parent",
  parentScope: { kind: "component", nodeId: "feat_login" },
  contextHash: `sha256:${"a".repeat(64)}`,
  objective: "Update login files",
  tasks: [
    {
      taskId: "task_page",
      targetKind: "leaf-file",
      nodeId: "feat_login",
      filePath: "app/login/page.tsx",
      objective: "Update the login page",
      acceptanceCriteria: ["Heading updated"],
      dependencyTaskIds: [],
      interfaceContractIds: [],
    },
    {
      taskId: "task_form",
      targetKind: "leaf-file",
      nodeId: "feat_login",
      filePath: "components/LoginForm.tsx",
      objective: "Update the form",
      acceptanceCriteria: ["Form updated"],
      dependencyTaskIds: [],
      interfaceContractIds: [],
    },
  ],
  contracts: [],
  rationale: "Two owned files",
};

describe("planner host delegate", () => {
  it("materializes authorized child ExecutorTasks through the scoped host", async () => {
    const parent = buildPlannerExecutorTask({
      runId: "run_parent",
      rootRunId: "run_root",
      projectId: "proj_1",
      executorBindingId: "model:test",
      scope: { kind: "component", nodeId: "feat_login" },
      mode: "change",
      objective: "Update login files",
      acceptanceCriteria: ["Login works"],
      contextBundleHash: "sha256:parent",
      allowedReadPaths: ["app/login/page.tsx", "components/LoginForm.tsx"],
    });

    const materializeCalls: string[] = [];
    const host = createScopedHarnessHost(parent, {
      async inspectNode() { throw new Error("unused"); },
      async listChildren() { return { nodeIds: [], totalCount: 0 }; },
      async readSource(_task, path) {
        return { path, sha256: "sha256:x", content: "x" };
      },
      async consultNode() { throw new Error("unused"); },
      async delegate(task, _plan, options) {
        return authorizePlannerDelegate({
          parentTask: task,
          hierarchyPlan,
          options,
          materializer: {
            async materialize(plan) {
              materializeCalls.push(plan.planId);
              return plan.tasks.map((planned, index) => ({
                taskId: planned.taskId,
                runId: `run_child_${index}`,
                targetKind: planned.targetKind,
                allowedReadPaths: planned.targetKind === "leaf-file"
                  ? [planned.filePath]
                  : [],
                allowedWritePaths: planned.targetKind === "leaf-file"
                  ? [planned.filePath]
                  : [],
                contextBundleHash: `sha256:child_${index}`,
              }));
            },
          },
        });
      },
      async submitProposal() { return { accepted: false, reason: "planner" }; },
      async requestDecision() { return { decisionId: "unused" }; },
    });

    const authorized = await host.delegate({
      taskId: parent.taskId,
      objective: hierarchyPlan.objective,
      tasks: hierarchyPlan.tasks.map((task) => ({
        taskId: `plan_1:${task.taskId}`,
        scope: {
          kind: "leaf-file" as const,
          nodeId: task.nodeId,
          filePath: task.filePath!,
        },
        role: "leaf" as const,
        objective: task.objective,
        dependencyTaskIds: [],
        acceptanceCriteria: task.acceptanceCriteria,
        interfaceContractIds: [],
      })),
      contracts: [],
    });

    expect(materializeCalls).toEqual(["plan_1"]);
    expect(authorized).toHaveLength(2);
    expect(authorized.map((task) => task.runId)).toEqual(["run_child_0", "run_child_1"]);
    expect(authorized.every((task) =>
      task.parentTaskId === parent.taskId &&
      task.executorBindingId === parent.executorBindingId &&
      task.rootRunId === parent.rootRunId
    )).toBe(true);
  });

  it("refuses delegate for a leaf parent role", async () => {
    const leaf = buildPlannerExecutorTask({
      runId: "run_leaf",
      rootRunId: "run_root",
      projectId: "proj_1",
      executorBindingId: "model:test",
      scope: { kind: "leaf-file", nodeId: "feat_login", filePath: "app/login/page.tsx" },
      mode: "change",
      objective: "Edit one file",
      acceptanceCriteria: ["Done"],
      contextBundleHash: "sha256:leaf",
      allowedReadPaths: ["app/login/page.tsx"],
    });
    // Force leaf role after build (builder always sets planner).
    const leafTask = { ...leaf, role: "leaf" as const, allowedWritePaths: ["app/login/page.tsx"] };

    await expect(authorizePlannerDelegate({
      parentTask: leafTask,
      hierarchyPlan,
      materializer: {
        async materialize() { return []; },
      },
    })).rejects.toThrow(/not available to a leaf/);
  });
});
