/**
 * Pluggable plan tools for AgentToolLoop — create_plan / update_plan_step / replan.
 *
 * These close over a PlanExecuteReplanMachine so the main loop can register
 * them without owning planning logic.
 */

import type { AgentToolDefinition } from "../types.js";
import type { PlanExecuteReplanMachine } from "./plan-machine.js";
import type { ReplanOp, ReplanPatch, SubtaskStatus } from "./types.js";

const SUBTASK_STATUSES: readonly SubtaskStatus[] = [
  "pending",
  "in_progress",
  "completed",
  "failed",
  "skipped",
];

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return undefined;
    out.push(item);
  }
  return out;
}

function parseSubtasks(raw: unknown): Array<{
  id: string;
  title: string;
  dependsOn?: string[];
  acceptanceCriteria?: string[];
  notes?: string[];
}> {
  if (!Array.isArray(raw)) {
    throw new Error("subtasks must be an array");
  }
  return raw.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new Error(`subtasks[${index}] must be an object`);
    }
    const row = item as Record<string, unknown>;
    const id = asString(row.id);
    const title = asString(row.title);
    if (!id || !title) {
      throw new Error(`subtasks[${index}] requires id and title strings`);
    }
    const dependsOn = asStringArray(row.dependsOn);
    const acceptanceCriteria = asStringArray(row.acceptanceCriteria);
    const notes = asStringArray(row.notes);
    return {
      id,
      title,
      ...(dependsOn ? { dependsOn } : {}),
      ...(acceptanceCriteria ? { acceptanceCriteria } : {}),
      ...(notes ? { notes } : {}),
    };
  });
}

function parseStatus(raw: unknown): SubtaskStatus | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || !SUBTASK_STATUSES.includes(raw as SubtaskStatus)) {
    throw new Error(
      `status must be one of ${SUBTASK_STATUSES.join(", ")}`,
    );
  }
  return raw as SubtaskStatus;
}

function parseReplanOps(raw: unknown): ReplanOp[] {
  if (!Array.isArray(raw)) {
    throw new Error("ops must be an array");
  }
  // Trust structured tool args; machine validates semantics.
  return raw as ReplanOp[];
}

function parseReplanPatch(args: Record<string, unknown>): ReplanPatch {
  const reason = asString(args.reason);
  if (!reason) throw new Error("replan requires reason string");
  const ops = parseReplanOps(args.ops);
  const goal = asString(args.goal);
  const constraints = asStringArray(args.constraints);
  return {
    reason,
    ops,
    ...(goal ? { goal } : {}),
    ...(constraints ? { constraints } : {}),
  };
}

/** Build the three plan tools bound to a shared machine instance. */
export function createPlanningTools(
  machine: PlanExecuteReplanMachine,
): AgentToolDefinition[] {
  const createPlanTool: AgentToolDefinition = {
    name: "create_plan",
    description:
      "Create a structured TaskPlan DAG for a complex multi-step goal. " +
      "Call once at the start of non-trivial work. Subtasks may declare dependsOn.",
    readOnly: false,
    parameters: {
      type: "object",
      properties: {
        goal: { type: "string", description: "Overall user goal" },
        constraints: {
          type: "array",
          items: { type: "string" },
          description: "Hard constraints to preserve across replans",
        },
        subtasks: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              title: { type: "string" },
              dependsOn: { type: "array", items: { type: "string" } },
              acceptanceCriteria: { type: "array", items: { type: "string" } },
              notes: { type: "array", items: { type: "string" } },
            },
            required: ["id", "title"],
            additionalProperties: false,
          },
        },
        planId: { type: "string" },
      },
      required: ["goal", "subtasks"],
      additionalProperties: false,
    },
    async execute(args) {
      try {
        const goal = asString(args.goal);
        if (!goal) throw new Error("goal is required");
        const subtasks = parseSubtasks(args.subtasks);
        const constraints = asStringArray(args.constraints);
        const planId = asString(args.planId);
        const plan = machine.createPlan({
          goal,
          subtasks,
          ...(constraints ? { constraints } : {}),
          ...(planId ? { planId } : {}),
        });
        const runnable = machine.getNextRunnable();
        return {
          ok: true,
          content: JSON.stringify({
            plan,
            runnableIds: runnable.map((s) => s.id),
            progress: machine.getProgress(),
          }),
          data: { plan, runnable },
        };
      } catch (error) {
        return {
          ok: false,
          isError: true,
          content: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };

  const updatePlanStepTool: AgentToolDefinition = {
    name: "update_plan_step",
    description:
      "Update a plan subtask status/notes (pending → in_progress → completed|failed|skipped). " +
      "Two consecutive failures on the same step should trigger replan.",
    readOnly: false,
    parameters: {
      type: "object",
      properties: {
        subtaskId: { type: "string" },
        status: {
          type: "string",
          enum: [...SUBTASK_STATUSES],
        },
        note: { type: "string" },
        incrementAttempt: { type: "boolean" },
        acceptanceCriteria: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: ["subtaskId"],
      additionalProperties: false,
    },
    async execute(args) {
      try {
        const subtaskId = asString(args.subtaskId);
        if (!subtaskId) throw new Error("subtaskId is required");
        const status = parseStatus(args.status);
        const note = asString(args.note);
        const acceptanceCriteria = asStringArray(args.acceptanceCriteria);
        const incrementAttempt =
          typeof args.incrementAttempt === "boolean"
            ? args.incrementAttempt
            : undefined;
        const plan = machine.updatePlanStep({
          subtaskId,
          ...(status ? { status } : {}),
          ...(note ? { note } : {}),
          ...(acceptanceCriteria ? { acceptanceCriteria } : {}),
          ...(incrementAttempt !== undefined ? { incrementAttempt } : {}),
        });
        const replanCheck = machine.shouldReplan();
        return {
          ok: true,
          content: JSON.stringify({
            plan,
            progress: machine.getProgress(),
            runnableIds: machine.getNextRunnable().map((s) => s.id),
            shouldReplan: replanCheck.should,
            replanReason: replanCheck.detail,
          }),
          data: { plan, shouldReplan: replanCheck },
        };
      } catch (error) {
        return {
          ok: false,
          isError: true,
          content: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };

  const replanTool: AgentToolDefinition = {
    name: "replan",
    description:
      "Rebuild remaining plan work after failures or blockers. Pass a structured " +
      "ops patch (split / reorder / fallback / add / remove / update). Completed " +
      "subtasks are preserved and cannot be demoted.",
    readOnly: false,
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string" },
        ops: {
          type: "array",
          description: "Structured ReplanOp list",
          items: { type: "object" },
        },
        goal: { type: "string" },
        constraints: { type: "array", items: { type: "string" } },
        previewOnly: {
          type: "boolean",
          description:
            "When true, only emit a replan prompt / suggested ops without applying",
        },
      },
      required: ["reason"],
      additionalProperties: false,
    },
    async execute(args) {
      try {
        const previewOnly = args.previewOnly === true;
        if (previewOnly || args.ops === undefined) {
          const prompt = machine.buildReplanPrompt(
            "explicit_request",
            asString(args.reason) ?? "explicit replan",
          );
          return {
            ok: true,
            content: JSON.stringify({ preview: true, prompt }),
            data: { prompt },
          };
        }
        const patch = parseReplanPatch(args);
        const { prompt, plan } = machine.replanWithPatch(
          patch,
          "explicit_request",
        );
        return {
          ok: true,
          content: JSON.stringify({
            plan,
            prompt,
            progress: machine.getProgress(),
            runnableIds: machine.getNextRunnable().map((s) => s.id),
          }),
          data: { plan, prompt },
        };
      } catch (error) {
        return {
          ok: false,
          isError: true,
          content: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };

  return [createPlanTool, updatePlanStepTool, replanTool];
}

export const PLANNING_TOOL_NAMES = [
  "create_plan",
  "update_plan_step",
  "replan",
] as const;

export type PlanningToolName = (typeof PLANNING_TOOL_NAMES)[number];
