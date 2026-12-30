/**
 * Partition a parent AgentToolLoop budget into per-child caps.
 *
 * Children never receive more than their equal share of the parent's remaining
 * budget, and per-task overrides can only tighten those caps further.
 */

import type { AgentToolLoopBudget } from "../types.js";
import type { ChildBudgetShare, SubagentTaskSpec } from "./types.js";

const DEFAULT_MAX_TURNS = 24;
const DEFAULT_MAX_WALL_MS = 180_000;
const DEFAULT_MAX_TOOL_CALLS = 64;

function positiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    return fallback;
  }
  return Math.floor(value);
}

/**
 * Compute the remaining parent budget (optionally after accounting for turns /
 * tool calls already spent). When remaining counts are omitted, the full parent
 * budget is treated as remaining.
 */
export function remainingParentBudget(
  parent: AgentToolLoopBudget | undefined,
  spent?: { turns?: number; toolCalls?: number; wallClockMs?: number },
): Required<Pick<AgentToolLoopBudget, "maxTurns" | "maxToolCalls" | "maxWallClockMs">> &
  Pick<AgentToolLoopBudget, "maxTokens"> {
  const maxTurns = positiveInt(parent?.maxTurns, DEFAULT_MAX_TURNS);
  const maxToolCalls = positiveInt(parent?.maxToolCalls, DEFAULT_MAX_TOOL_CALLS);
  const maxWallClockMs = positiveInt(parent?.maxWallClockMs, DEFAULT_MAX_WALL_MS);
  const turnsSpent = Math.max(0, spent?.turns ?? 0);
  const toolsSpent = Math.max(0, spent?.toolCalls ?? 0);
  const wallSpent = Math.max(0, spent?.wallClockMs ?? 0);

  const remaining: Required<
    Pick<AgentToolLoopBudget, "maxTurns" | "maxToolCalls" | "maxWallClockMs">
  > &
    Pick<AgentToolLoopBudget, "maxTokens"> = {
    maxTurns: Math.max(1, maxTurns - turnsSpent),
    maxToolCalls: Math.max(1, maxToolCalls - toolsSpent),
    maxWallClockMs: Math.max(1_000, maxWallClockMs - wallSpent),
  };

  if (typeof parent?.maxTokens === "number" && Number.isFinite(parent.maxTokens)) {
    remaining.maxTokens = Math.max(1, Math.floor(parent.maxTokens));
  }
  return remaining;
}

/**
 * Split remaining parent budget across `childCount` concurrent children.
 * Each child receives at least 1 turn / 1 tool call / 1s wall clock.
 */
export function partitionChildBudget(
  remaining: AgentToolLoopBudget,
  childCount: number,
  taskOverride?: AgentToolLoopBudget,
): ChildBudgetShare {
  const n = Math.max(1, Math.floor(childCount));
  const shareTurns = Math.max(
    1,
    Math.floor(positiveInt(remaining.maxTurns, DEFAULT_MAX_TURNS) / n),
  );
  const shareTools = Math.max(
    1,
    Math.floor(positiveInt(remaining.maxToolCalls, DEFAULT_MAX_TOOL_CALLS) / n),
  );
  const shareWall = Math.max(
    1_000,
    Math.floor(positiveInt(remaining.maxWallClockMs, DEFAULT_MAX_WALL_MS) / n),
  );

  let maxTurns = shareTurns;
  let maxToolCalls = shareTools;
  let maxWallClockMs = shareWall;
  let maxTokens: number | undefined;

  if (typeof remaining.maxTokens === "number") {
    maxTokens = Math.max(1, Math.floor(remaining.maxTokens / n));
  }

  if (taskOverride) {
    if (typeof taskOverride.maxTurns === "number") {
      maxTurns = Math.min(maxTurns, positiveInt(taskOverride.maxTurns, maxTurns));
    }
    if (typeof taskOverride.maxToolCalls === "number") {
      maxToolCalls = Math.min(
        maxToolCalls,
        positiveInt(taskOverride.maxToolCalls, maxToolCalls),
      );
    }
    if (typeof taskOverride.maxWallClockMs === "number") {
      maxWallClockMs = Math.min(
        maxWallClockMs,
        positiveInt(taskOverride.maxWallClockMs, maxWallClockMs),
      );
    }
    if (typeof taskOverride.maxTokens === "number" && maxTokens !== undefined) {
      maxTokens = Math.min(
        maxTokens,
        positiveInt(taskOverride.maxTokens, maxTokens),
      );
    } else if (typeof taskOverride.maxTokens === "number") {
      maxTokens = positiveInt(taskOverride.maxTokens, 1);
    }
  }

  return {
    maxTurns,
    maxToolCalls,
    maxWallClockMs,
    ...(maxTokens !== undefined ? { maxTokens } : {}),
  };
}

/** Build per-task child budgets for a whole delegation batch. */
export function budgetsForBatch(
  parentBudget: AgentToolLoopBudget | undefined,
  tasks: readonly SubagentTaskSpec[],
  spent?: { turns?: number; toolCalls?: number; wallClockMs?: number },
): Map<string, ChildBudgetShare> {
  const remaining = remainingParentBudget(parentBudget, spent);
  const out = new Map<string, ChildBudgetShare>();
  for (const task of tasks) {
    out.set(
      task.id,
      partitionChildBudget(remaining, tasks.length, task.budget),
    );
  }
  return out;
}
