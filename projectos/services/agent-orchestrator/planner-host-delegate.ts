import {
  ExecutorTaskSchema,
  type ExecutorDelegationPlan,
  type ExecutorTask,
} from "../../contracts/executor-adapter.js";
import type { HierarchyDelegationPlan } from "../../contracts/hierarchy-delegation.js";
import { ProjectOSError } from "../../errors.js";
import {
  interfaceContractsForHierarchyChild,
  normalizeHierarchyDelegationPlan,
} from "../harness/hierarchy-plan-adapter.js";
import type { HarnessCallOptions } from "../harness/executor-adapter.js";
import { cloneJson } from "../../utils/json.js";

/**
 * Planner `host.delegate` authorization seam.
 *
 * Materializes server-owned child runs from a hierarchy plan, then returns
 * ExecutorTask identities the scoped harness host can validate. Keeps the
 * existing leaf path untouched: only planner parents call this.
 */

export interface PlannerDelegateChildBinding {
  taskId: string;
  runId: string;
  targetKind: "planner" | "leaf-file";
  /** Context / file identity used for allowed paths on the child task. */
  allowedReadPaths: string[];
  allowedWritePaths: string[];
  contextBundleHash: string;
}

export interface PlannerDelegateMaterializer {
  /**
   * Create queued child runs for the plan (existing HierarchyDelegationDependency).
   * Must return one binding per plan task, already bound in the orchestrator.
   */
  materialize(
    plan: HierarchyDelegationPlan,
    options?: HarnessCallOptions,
  ): Promise<PlannerDelegateChildBinding[]>;
}

export interface AuthorizePlannerDelegateInput {
  parentTask: ExecutorTask;
  hierarchyPlan: HierarchyDelegationPlan;
  materializer: PlannerDelegateMaterializer;
  options?: HarnessCallOptions | undefined;
}

/**
 * Authorize a planner delegation through the harness host contract shape:
 * materialize children, then return ExecutorTask[] matching the normalized plan.
 */
export async function authorizePlannerDelegate(
  input: AuthorizePlannerDelegateInput,
): Promise<ExecutorTask[]> {
  if (input.options?.signal?.aborted) {
    throw new ProjectOSError("operation_cancelled", "Task was cancelled before delegation");
  }
  if (input.parentTask.role !== "planner" && input.parentTask.role !== "global") {
    throw new ProjectOSError(
      "not_implemented",
      "Host operation 'delegate' is not available to a leaf task yet",
    );
  }

  const normalized = normalizeHierarchyDelegationPlan(input.hierarchyPlan);
  if (normalized.taskId !== input.parentTask.taskId &&
    normalized.taskId !== input.parentTask.runId) {
    // Hierarchy plans use parentRunId as taskId; accept either binding.
    const rebound = {
      ...normalized,
      taskId: input.parentTask.taskId,
    } satisfies ExecutorDelegationPlan;
    return authorizeNormalized(input, rebound);
  }
  return authorizeNormalized(input, {
    ...normalized,
    taskId: input.parentTask.taskId,
  });
}

async function authorizeNormalized(
  input: AuthorizePlannerDelegateInput,
  plan: ExecutorDelegationPlan,
): Promise<ExecutorTask[]> {
  const bindings = await input.materializer.materialize(input.hierarchyPlan, input.options);
  if (bindings.length !== plan.tasks.length) {
    throw new ProjectOSError(
      "agent_orchestration_failed",
      "The server did not authorize every delegated task",
    );
  }
  const byTaskId = new Map(bindings.map((binding) => [binding.taskId, binding]));
  if (byTaskId.size !== bindings.length) {
    throw new ProjectOSError(
      "agent_orchestration_failed",
      "The server returned duplicate delegated task bindings",
    );
  }

  return plan.tasks.map((planned) => {
    const binding = byTaskId.get(planned.taskId) ??
      // Plans may store unqualified ids; try suffix match after planId prefix.
      [...byTaskId.entries()].find(([id]) => id === planned.taskId || planned.taskId.endsWith(`:${id}`))?.[1];
    if (!binding) {
      throw new ProjectOSError(
        "agent_orchestration_failed",
        `The server returned an unknown delegated task '${planned.taskId}'`,
      );
    }
    const contracts = interfaceContractsForHierarchyChild(
      planned.taskId,
      input.parentTask.interfaceContracts,
      plan,
    );
    return ExecutorTaskSchema.parse({
      taskId: planned.taskId,
      runId: binding.runId,
      parentTaskId: input.parentTask.taskId,
      rootRunId: input.parentTask.rootRunId,
      projectId: input.parentTask.projectId,
      executorBindingId: input.parentTask.executorBindingId,
      scope: planned.scope,
      mode: input.parentTask.mode,
      role: planned.role,
      objective: planned.objective,
      dependencyTaskIds: planned.dependencyTaskIds,
      acceptanceCriteria: planned.acceptanceCriteria,
      interfaceContractIds: contracts.map((contract) => contract.contractId),
      interfaceContracts: contracts,
      contextBundleHash: binding.contextBundleHash,
      allowedReadPaths: [...binding.allowedReadPaths],
      allowedWritePaths: [...binding.allowedWritePaths],
    });
  });
}

/** Build a planner ExecutorTask identity for host scoping. */
export function buildPlannerExecutorTask(input: {
  runId: string;
  rootRunId: string;
  projectId: string;
  executorBindingId: string;
  scope: ExecutorTask["scope"];
  mode: ExecutorTask["mode"];
  objective: string;
  acceptanceCriteria: string[];
  contextBundleHash: string;
  allowedReadPaths: string[];
  interfaceContracts?: ExecutorTask["interfaceContracts"];
}): ExecutorTask {
  const contracts = input.interfaceContracts ?? [];
  return ExecutorTaskSchema.parse({
    taskId: input.runId,
    runId: input.runId,
    rootRunId: input.rootRunId,
    projectId: input.projectId,
    executorBindingId: input.executorBindingId,
    scope: cloneJson(input.scope),
    mode: input.mode,
    role: "planner",
    objective: input.objective.trim() || "Plan delegated work",
    dependencyTaskIds: [],
    acceptanceCriteria: input.acceptanceCriteria,
    interfaceContractIds: contracts.map((contract) => contract.contractId),
    interfaceContracts: contracts,
    contextBundleHash: input.contextBundleHash,
    allowedReadPaths: [...input.allowedReadPaths],
    allowedWritePaths: [],
  });
}
