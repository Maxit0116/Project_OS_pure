/**
 * Deterministic Plan-Execute-Replan state machine for AgentToolLoop (AG-04).
 */

import type {
  CreatePlanInput,
  PlanEvent,
  PlanProgress,
  PlanSubtask,
  ReplanOp,
  ReplanPatch,
  ReplanPolicy,
  ReplanPrompt,
  ReplanTriggerReason,
  SubtaskStatus,
  TaskPlan,
  UpdatePlanStepInput,
} from "./types.js";
import { DEFAULT_REPLAN_POLICY } from "./types.js";

function nowIso(now?: string): string {
  return now ?? new Date().toISOString();
}

function cloneSubtask(subtask: PlanSubtask): PlanSubtask {
  return {
    ...subtask,
    dependsOn: [...subtask.dependsOn],
    acceptanceCriteria: [...subtask.acceptanceCriteria],
    notes: [...subtask.notes],
  };
}

function clonePlan(plan: TaskPlan): TaskPlan {
  return {
    ...plan,
    constraints: [...plan.constraints],
    subtasks: plan.subtasks.map(cloneSubtask),
  };
}

function assertUniqueIds(subtasks: readonly { id: string }[]): void {
  const seen = new Set<string>();
  for (const subtask of subtasks) {
    if (seen.has(subtask.id)) {
      throw new Error(`Duplicate subtask id '${subtask.id}'`);
    }
    seen.add(subtask.id);
  }
}

function assertAcyclic(subtasks: readonly PlanSubtask[]): void {
  const byId = new Map(subtasks.map((s) => [s.id, s]));
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (id: string): void => {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      throw new Error(`Cyclic dependency involving '${id}'`);
    }
    visiting.add(id);
    const node = byId.get(id);
    if (!node) {
      throw new Error(`Unknown dependency '${id}'`);
    }
    for (const dep of node.dependsOn) {
      if (!byId.has(dep)) {
        throw new Error(`Subtask '${id}' depends on missing '${dep}'`);
      }
      visit(dep);
    }
    visiting.delete(id);
    visited.add(id);
  };

  for (const subtask of subtasks) visit(subtask.id);
}

/** Dependencies that count as satisfied for scheduling. */
function dependencySatisfied(status: SubtaskStatus): boolean {
  return status === "completed" || status === "skipped";
}

/**
 * Returns pending (or optionally failed-reset) subtasks whose dependsOn are
 * all completed/skipped, in stable plan order.
 */
export function getNextRunnableSubtasks(
  plan: TaskPlan,
  options: { includeFailed?: boolean } = {},
): PlanSubtask[] {
  const byId = new Map(plan.subtasks.map((s) => [s.id, s]));
  const runnable: PlanSubtask[] = [];

  for (const subtask of plan.subtasks) {
    const eligible =
      subtask.status === "pending" ||
      (options.includeFailed === true && subtask.status === "failed");
    if (!eligible) continue;

    const depsOk = subtask.dependsOn.every((depId) => {
      const dep = byId.get(depId);
      return dep !== undefined && dependencySatisfied(dep.status);
    });
    if (depsOk) runnable.push(cloneSubtask(subtask));
  }
  return runnable;
}

export function computePlanProgress(plan: TaskPlan): PlanProgress {
  let completed = 0;
  let failed = 0;
  let pending = 0;
  let inProgress = 0;
  let skipped = 0;

  for (const subtask of plan.subtasks) {
    switch (subtask.status) {
      case "completed":
        completed += 1;
        break;
      case "failed":
        failed += 1;
        break;
      case "pending":
        pending += 1;
        break;
      case "in_progress":
        inProgress += 1;
        break;
      case "skipped":
        skipped += 1;
        break;
    }
  }

  const total = plan.subtasks.length;
  const doneLike = completed + skipped;
  const percentComplete =
    total === 0 ? 100 : Math.round((doneLike / total) * 1000) / 10;
  const isComplete = total > 0 && doneLike === total;
  const runnable = getNextRunnableSubtasks(plan);
  const isBlocked =
    !isComplete &&
    runnable.length === 0 &&
    inProgress === 0 &&
    (failed > 0 || pending > 0);

  return {
    completed,
    failed,
    pending,
    inProgress,
    skipped,
    total,
    percentComplete,
    isComplete,
    isBlocked,
  };
}

export interface PlanMachineOptions {
  policy?: Partial<ReplanPolicy>;
  onEvent?: (event: PlanEvent) => void;
  idFactory?: () => string;
}

/**
 * Owns a single TaskPlan, tracks consecutive failures, and emits UI events.
 */
export class PlanExecuteReplanMachine {
  private plan: TaskPlan | null = null;
  private consecutiveFailures = 0;
  private lastFailedSubtaskId: string | null = null;
  private readonly policy: ReplanPolicy;
  private readonly onEvent: ((event: PlanEvent) => void) | undefined;
  private readonly idFactory: () => string;
  private seq = 0;

  constructor(options: PlanMachineOptions = {}) {
    this.policy = {
      ...DEFAULT_REPLAN_POLICY,
      ...options.policy,
    };
    this.onEvent = options.onEvent;
    this.idFactory =
      options.idFactory ??
      (() => {
        this.seq += 1;
        return `plan_${this.seq}_${Date.now().toString(36)}`;
      });
  }

  getPlan(): TaskPlan | null {
    return this.plan ? clonePlan(this.plan) : null;
  }

  getConsecutiveFailures(): number {
    return this.consecutiveFailures;
  }

  createPlan(input: CreatePlanInput): TaskPlan {
    if (!input.goal.trim()) {
      throw new Error("Plan goal must be non-empty");
    }
    if (input.subtasks.length === 0) {
      throw new Error("Plan requires at least one subtask");
    }
    assertUniqueIds(input.subtasks);

    const timestamp = nowIso(input.now);
    const subtasks: PlanSubtask[] = input.subtasks.map((raw) => ({
      id: raw.id,
      title: raw.title,
      dependsOn: [...(raw.dependsOn ?? [])],
      acceptanceCriteria: [...(raw.acceptanceCriteria ?? [])],
      status: "pending" as const,
      attempts: 0,
      notes: [...(raw.notes ?? [])],
    }));
    assertAcyclic(subtasks);

    this.plan = {
      id: input.planId ?? this.idFactory(),
      goal: input.goal.trim(),
      constraints: [...(input.constraints ?? [])],
      subtasks,
      version: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.consecutiveFailures = 0;
    this.lastFailedSubtaskId = null;

    this.emit({
      kind: "plan_created",
      planId: this.plan.id,
      goal: this.plan.goal,
      subtaskCount: this.plan.subtasks.length,
      timestamp,
    });
    this.emitProgress(timestamp);
    return this.getPlan()!;
  }

  updatePlanStep(input: UpdatePlanStepInput): TaskPlan {
    const plan = this.requirePlan();
    const subtask = plan.subtasks.find((s) => s.id === input.subtaskId);
    if (!subtask) {
      throw new Error(`Unknown subtask '${input.subtaskId}'`);
    }

    const timestamp = nowIso(input.now);
    const previousStatus = subtask.status;
    if (input.status !== undefined) {
      subtask.status = input.status;
    }
    if (input.acceptanceCriteria !== undefined) {
      subtask.acceptanceCriteria = [...input.acceptanceCriteria];
    }
    if (input.note !== undefined && input.note.trim()) {
      subtask.notes.push(input.note.trim());
    }

    const shouldIncrement =
      input.incrementAttempt === true ||
      (input.incrementAttempt !== false &&
        (input.status === "failed" ||
          (input.status === "in_progress" && previousStatus !== "in_progress")));
    if (shouldIncrement) {
      subtask.attempts += 1;
    }

    plan.updatedAt = timestamp;

    if (input.status === "failed") {
      if (this.lastFailedSubtaskId === subtask.id) {
        this.consecutiveFailures += 1;
      } else {
        this.consecutiveFailures = 1;
        this.lastFailedSubtaskId = subtask.id;
      }
    } else if (input.status === "completed" || input.status === "skipped") {
      this.consecutiveFailures = 0;
      this.lastFailedSubtaskId = null;
    }

    this.emit({
      kind: "plan_step_updated",
      planId: plan.id,
      subtaskId: subtask.id,
      status: subtask.status,
      attempts: subtask.attempts,
      timestamp,
    });
    this.emitProgress(timestamp);
    return this.getPlan()!;
  }

  getNextRunnable(): PlanSubtask[] {
    return getNextRunnableSubtasks(this.requirePlan());
  }

  getProgress(): PlanProgress {
    return computePlanProgress(this.requirePlan());
  }

  /**
   * True when policy says we should replan (consecutive failures, explicit,
   * or DAG blocked with no runnable work).
   */
  shouldReplan(
    reason?: ReplanTriggerReason,
  ): { should: boolean; reason: ReplanTriggerReason; detail: string } {
    const plan = this.requirePlan();
    if (reason === "explicit_request") {
      return {
        should: true,
        reason: "explicit_request",
        detail: "Caller requested replan",
      };
    }
    if (
      this.consecutiveFailures >= this.policy.maxConsecutiveFailures &&
      this.lastFailedSubtaskId
    ) {
      return {
        should: true,
        reason: "consecutive_failures",
        detail: `Subtask '${this.lastFailedSubtaskId}' failed ${this.consecutiveFailures} consecutive times (threshold ${this.policy.maxConsecutiveFailures})`,
      };
    }
    const progress = computePlanProgress(plan);
    if (progress.isBlocked) {
      return {
        should: true,
        reason: "blocked_dag",
        detail: "No runnable subtasks remain while plan is incomplete",
      };
    }
    return {
      should: false,
      reason: reason ?? "consecutive_failures",
      detail: "Replan threshold not met",
    };
  }

  /**
   * Builds a structured replan prompt / suggested patch without mutating the plan.
   * Completed work is listed so the model (or offline patch) must preserve it.
   */
  buildReplanPrompt(
    reason: ReplanTriggerReason = "explicit_request",
    detail?: string,
    now?: string,
  ): ReplanPrompt {
    const plan = this.requirePlan();
    const timestamp = nowIso(now);
    const decision = this.shouldReplan(reason);
    const failedSubtask = this.lastFailedSubtaskId
      ? plan.subtasks.find((s) => s.id === this.lastFailedSubtaskId)
      : undefined;
    const completedSubtasks = plan.subtasks.filter(
      (s) => s.status === "completed" || s.status === "skipped",
    );
    const remainingSubtasks = plan.subtasks.filter(
      (s) => s.status !== "completed" && s.status !== "skipped",
    );

    const suggestedOps = this.suggestReplanOps(failedSubtask);

    this.emit({
      kind: "replan_triggered",
      planId: plan.id,
      reason: detail ?? decision.detail,
      consecutiveFailures: this.consecutiveFailures,
      ...(failedSubtask ? { subtaskId: failedSubtask.id } : {}),
      timestamp,
    });

    return {
      planId: plan.id,
      goal: plan.goal,
      reason: decision.should ? decision.reason : reason,
      detail: detail ?? decision.detail,
      consecutiveFailures: this.consecutiveFailures,
      ...(failedSubtask ? { failedSubtask: cloneSubtask(failedSubtask) } : {}),
      completedSubtasks: completedSubtasks.map(cloneSubtask),
      remainingSubtasks: remainingSubtasks.map(cloneSubtask),
      instructions: [
        "Replan the remaining work without losing completed subtasks.",
        "You may split, reorder, add fallbacks, or soft-remove blocked steps.",
        "Return a ReplanPatch with ops only — do not recreate completed ids as pending.",
        `Completed ids to preserve: ${completedSubtasks.map((s) => s.id).join(", ") || "(none)"}`,
      ].join(" "),
      suggestedOps,
      timestamp,
    };
  }

  /** Apply a structured replan patch; completed/skipped work is never demoted. */
  applyReplan(patch: ReplanPatch, now?: string): TaskPlan {
    const plan = this.requirePlan();
    const timestamp = nowIso(now);
    const previousVersion = plan.version;
    const preservedCompletedIds = plan.subtasks
      .filter((s) => s.status === "completed" || s.status === "skipped")
      .map((s) => s.id);
    const beforeIds = new Set(plan.subtasks.map((s) => s.id));

    if (patch.goal !== undefined && patch.goal.trim()) {
      plan.goal = patch.goal.trim();
    }
    if (patch.constraints !== undefined) {
      plan.constraints = [...patch.constraints];
    }

    for (const op of patch.ops) {
      this.applyOp(plan, op, preservedCompletedIds);
    }

    assertUniqueIds(plan.subtasks);
    assertAcyclic(plan.subtasks);

    // Guard: completed work must still exist and remain completed/skipped.
    for (const id of preservedCompletedIds) {
      const still = plan.subtasks.find((s) => s.id === id);
      if (!still) {
        throw new Error(
          `Replan illegally removed completed subtask '${id}'`,
        );
      }
      if (still.status !== "completed" && still.status !== "skipped") {
        throw new Error(
          `Replan illegally demoted completed subtask '${id}' to '${still.status}'`,
        );
      }
    }

    plan.version += 1;
    plan.updatedAt = timestamp;
    this.consecutiveFailures = 0;
    this.lastFailedSubtaskId = null;

    const afterIds = new Set(plan.subtasks.map((s) => s.id));
    const addedIds = [...afterIds].filter((id) => !beforeIds.has(id));
    const removedIds = [...beforeIds].filter((id) => !afterIds.has(id));

    this.emit({
      kind: "replan_applied",
      planId: plan.id,
      previousVersion,
      newVersion: plan.version,
      preservedCompletedIds: [...preservedCompletedIds],
      addedIds,
      removedIds,
      timestamp,
    });
    this.emitProgress(timestamp);
    return this.getPlan()!;
  }

  /** Convenience: emit replan prompt and apply an offline/suggested patch. */
  replanWithPatch(
    patch: ReplanPatch,
    reason: ReplanTriggerReason = "explicit_request",
    now?: string,
  ): { prompt: ReplanPrompt; plan: TaskPlan } {
    const prompt = this.buildReplanPrompt(reason, patch.reason, now);
    const plan = this.applyReplan(patch, now);
    return { prompt, plan };
  }

  private suggestReplanOps(failed?: PlanSubtask): ReplanOp[] {
    if (!failed) {
      return [];
    }
    const baseId = failed.id;
    return [
      {
        op: "split",
        subtaskId: baseId,
        parts: [
          {
            id: `${baseId}_a`,
            title: `${failed.title} (part A)`,
            acceptanceCriteria: failed.acceptanceCriteria.slice(0, 1),
            dependsOn: [...failed.dependsOn],
          },
          {
            id: `${baseId}_b`,
            title: `${failed.title} (part B / fallback)`,
            acceptanceCriteria:
              failed.acceptanceCriteria.slice(1).length > 0
                ? failed.acceptanceCriteria.slice(1)
                : [`Complete remaining work for ${failed.title}`],
            dependsOn: [`${baseId}_a`],
          },
        ],
      },
    ];
  }

  private applyOp(
    plan: TaskPlan,
    op: ReplanOp,
    preservedCompletedIds: readonly string[],
  ): void {
    switch (op.op) {
      case "add": {
        if (plan.subtasks.some((s) => s.id === op.subtask.id)) {
          throw new Error(`Cannot add duplicate subtask '${op.subtask.id}'`);
        }
        if (preservedCompletedIds.includes(op.subtask.id)) {
          throw new Error(
            `Cannot re-add preserved completed id '${op.subtask.id}'`,
          );
        }
        const next: PlanSubtask = {
          id: op.subtask.id,
          title: op.subtask.title,
          dependsOn: [...(op.subtask.dependsOn ?? [])],
          acceptanceCriteria: [...(op.subtask.acceptanceCriteria ?? [])],
          status: op.subtask.status ?? "pending",
          attempts: op.subtask.attempts ?? 0,
          notes: [...(op.subtask.notes ?? [])],
        };
        if (op.afterId) {
          const idx = plan.subtasks.findIndex((s) => s.id === op.afterId);
          if (idx < 0) {
            throw new Error(`afterId '${op.afterId}' not found`);
          }
          plan.subtasks.splice(idx + 1, 0, next);
        } else {
          plan.subtasks.push(next);
        }
        break;
      }
      case "remove": {
        if (preservedCompletedIds.includes(op.subtaskId)) {
          throw new Error(
            `Cannot remove completed subtask '${op.subtaskId}'`,
          );
        }
        const soft = op.soft !== false;
        const idx = plan.subtasks.findIndex((s) => s.id === op.subtaskId);
        if (idx < 0) {
          throw new Error(`Unknown subtask '${op.subtaskId}'`);
        }
        if (soft) {
          const target = plan.subtasks[idx]!;
          target.status = "skipped";
          target.notes.push("Soft-removed during replan");
        } else {
          plan.subtasks.splice(idx, 1);
          for (const sub of plan.subtasks) {
            sub.dependsOn = sub.dependsOn.filter((d) => d !== op.subtaskId);
          }
        }
        break;
      }
      case "update": {
        if (preservedCompletedIds.includes(op.subtaskId) && op.resetStatus) {
          throw new Error(
            `Cannot reset completed subtask '${op.subtaskId}'`,
          );
        }
        const target = plan.subtasks.find((s) => s.id === op.subtaskId);
        if (!target) {
          throw new Error(`Unknown subtask '${op.subtaskId}'`);
        }
        if (op.title !== undefined) target.title = op.title;
        if (op.dependsOn !== undefined) target.dependsOn = [...op.dependsOn];
        if (op.acceptanceCriteria !== undefined) {
          target.acceptanceCriteria = [...op.acceptanceCriteria];
        }
        if (op.notes !== undefined) {
          target.notes.push(...op.notes);
        }
        if (op.resetStatus === true) {
          if (
            target.status === "completed" ||
            target.status === "skipped"
          ) {
            throw new Error(
              `Cannot reset terminal subtask '${op.subtaskId}'`,
            );
          }
          target.status = "pending";
        }
        break;
      }
      case "reorder": {
        const byId = new Map(plan.subtasks.map((s) => [s.id, s]));
        if (op.orderedIds.length !== plan.subtasks.length) {
          throw new Error("reorder orderedIds must cover every subtask");
        }
        const next: PlanSubtask[] = [];
        for (const id of op.orderedIds) {
          const item = byId.get(id);
          if (!item) throw new Error(`reorder references unknown '${id}'`);
          next.push(item);
        }
        plan.subtasks = next;
        break;
      }
      case "split": {
        if (preservedCompletedIds.includes(op.subtaskId)) {
          throw new Error(`Cannot split completed subtask '${op.subtaskId}'`);
        }
        const idx = plan.subtasks.findIndex((s) => s.id === op.subtaskId);
        if (idx < 0) throw new Error(`Unknown subtask '${op.subtaskId}'`);
        if (op.parts.length < 2) {
          throw new Error("split requires at least two parts");
        }
        const original = plan.subtasks[idx]!;
        const parts: PlanSubtask[] = op.parts.map((part, partIndex) => ({
          id: part.id,
          title: part.title,
          dependsOn:
            part.dependsOn !== undefined
              ? [...part.dependsOn]
              : partIndex === 0
                ? [...original.dependsOn]
                : [op.parts[partIndex - 1]!.id],
          acceptanceCriteria: [...part.acceptanceCriteria],
          status: "pending" as const,
          attempts: 0,
          notes: [`Split from '${original.id}': ${original.title}`],
        }));
        plan.subtasks.splice(idx, 1, ...parts);
        for (const sub of plan.subtasks) {
          if (sub.dependsOn.includes(op.subtaskId)) {
            sub.dependsOn = sub.dependsOn.flatMap((d) =>
              d === op.subtaskId ? [parts[parts.length - 1]!.id] : [d],
            );
          }
        }
        break;
      }
      case "fallback": {
        if (preservedCompletedIds.includes(op.subtaskId)) {
          throw new Error(
            `Cannot attach fallback to completed '${op.subtaskId}'`,
          );
        }
        const idx = plan.subtasks.findIndex((s) => s.id === op.subtaskId);
        if (idx < 0) throw new Error(`Unknown subtask '${op.subtaskId}'`);
        const original = plan.subtasks[idx]!;
        original.status = "skipped";
        original.notes.push(
          `Superseded by fallback '${op.fallback.id}' during replan`,
        );
        const fallback: PlanSubtask = {
          id: op.fallback.id,
          title: op.fallback.title,
          dependsOn: [
            ...(op.fallback.dependsOn ?? original.dependsOn),
          ],
          acceptanceCriteria: [...op.fallback.acceptanceCriteria],
          status: "pending",
          attempts: 0,
          notes: [
            ...(op.fallback.notes ?? []),
            `Fallback for '${original.id}'`,
          ],
        };
        plan.subtasks.splice(idx + 1, 0, fallback);
        for (const sub of plan.subtasks) {
          if (sub.id === fallback.id) continue;
          if (sub.dependsOn.includes(op.subtaskId)) {
            sub.dependsOn = sub.dependsOn.map((d) =>
              d === op.subtaskId ? fallback.id : d,
            );
          }
        }
        break;
      }
      default: {
        const _exhaustive: never = op;
        throw new Error(`Unknown replan op ${JSON.stringify(_exhaustive)}`);
      }
    }
  }

  private requirePlan(): TaskPlan {
    if (!this.plan) {
      throw new Error("No active plan — call createPlan first");
    }
    return this.plan;
  }

  private emit(event: PlanEvent): void {
    this.onEvent?.(event);
  }

  private emitProgress(timestamp: string): void {
    const plan = this.requirePlan();
    const progress = computePlanProgress(plan);
    this.emit({
      kind: "plan_progress",
      planId: plan.id,
      completed: progress.completed,
      failed: progress.failed,
      pending: progress.pending,
      inProgress: progress.inProgress,
      skipped: progress.skipped,
      total: progress.total,
      percentComplete: progress.percentComplete,
      timestamp,
    });
  }
}
