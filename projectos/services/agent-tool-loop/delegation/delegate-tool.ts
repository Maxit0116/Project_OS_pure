/**
 * `delegate_subtask` — parent AgentToolLoop tool for scoped sub-agent fan-out.
 */

import type { AgentToolDefinition } from "../types.js";
import type { SubagentWorktreeCoordinator } from "./coordinator.js";
import type { SubagentMode, SubagentTaskSpec } from "./types.js";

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

function asPositiveInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    return undefined;
  }
  return Math.floor(value);
}

function parseMode(raw: unknown): SubagentMode {
  if (raw === "research" || raw === "coding") return raw;
  throw new Error("mode must be 'research' or 'coding'");
}

function parseBudget(raw: unknown): SubagentTaskSpec["budget"] | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object") {
    throw new Error("budget must be an object");
  }
  const row = raw as Record<string, unknown>;
  const budget: NonNullable<SubagentTaskSpec["budget"]> = {};
  const maxTurns = asPositiveInt(row.maxTurns);
  const maxToolCalls = asPositiveInt(row.maxToolCalls);
  const maxWallClockMs = asPositiveInt(row.maxWallClockMs);
  const maxTokens = asPositiveInt(row.maxTokens);
  if (maxTurns !== undefined) budget.maxTurns = maxTurns;
  if (maxToolCalls !== undefined) budget.maxToolCalls = maxToolCalls;
  if (maxWallClockMs !== undefined) budget.maxWallClockMs = maxWallClockMs;
  if (maxTokens !== undefined) budget.maxTokens = maxTokens;
  return budget;
}

function parseOneSubtask(
  raw: Record<string, unknown>,
  indexLabel: string,
): SubagentTaskSpec {
  const id = asString(raw.id);
  const prompt = asString(raw.prompt) ?? asString(raw.goal);
  if (!id) throw new Error(`${indexLabel} requires id string`);
  if (!prompt) throw new Error(`${indexLabel} requires prompt string`);
  const mode = parseMode(raw.mode);
  const ownedPaths = asStringArray(raw.ownedPaths);
  if (mode === "coding" && (!ownedPaths || ownedPaths.length === 0)) {
    throw new Error(`${indexLabel}: coding mode requires ownedPaths`);
  }
  const budget = parseBudget(raw.budget);
  return {
    id,
    prompt,
    mode,
    ...(ownedPaths ? { ownedPaths } : {}),
    ...(budget ? { budget } : {}),
  };
}

function parseSubtasks(args: Record<string, unknown>): SubagentTaskSpec[] {
  if (Array.isArray(args.subtasks)) {
    return args.subtasks.map((item, index) => {
      if (!item || typeof item !== "object") {
        throw new Error(`subtasks[${index}] must be an object`);
      }
      return parseOneSubtask(item as Record<string, unknown>, `subtasks[${index}]`);
    });
  }

  // Single-task convenience: top-level id/prompt/mode.
  if (args.id !== undefined || args.prompt !== undefined || args.mode !== undefined) {
    return [parseOneSubtask(args, "delegate_subtask")];
  }

  throw new Error(
    "delegate_subtask requires subtasks[] or top-level id/prompt/mode",
  );
}

/** Build the delegate_subtask tool bound to a shared coordinator. */
export function createDelegationTools(
  coordinator: SubagentWorktreeCoordinator,
): AgentToolDefinition[] {
  const delegateSubtaskTool: AgentToolDefinition = {
    name: "delegate_subtask",
    description:
      "Delegate one or more scoped sub-tasks to child AgentToolLoop runs. " +
      "Use mode='research' for read-only exploration (no worktree). " +
      "Use mode='coding' with ownedPaths for isolated git-worktree coding; " +
      "parallel coding children must not overlap ownership. " +
      "Returns structured summaries, changed files, and unified diffs. " +
      "File-overlap conflicts abort merge-back without corrupting the parent workspace.",
    readOnly: false,
    parameters: {
      type: "object",
      properties: {
        subtasks: {
          type: "array",
          description: "Batch of sub-tasks to run (bounded parallel).",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              prompt: { type: "string" },
              mode: { type: "string", enum: ["research", "coding"] },
              ownedPaths: {
                type: "array",
                items: { type: "string" },
                description: "Required for coding: ownership fence prefixes",
              },
              budget: {
                type: "object",
                properties: {
                  maxTurns: { type: "integer", minimum: 1 },
                  maxToolCalls: { type: "integer", minimum: 1 },
                  maxWallClockMs: { type: "integer", minimum: 1 },
                  maxTokens: { type: "integer", minimum: 1 },
                },
                additionalProperties: false,
              },
            },
            required: ["id", "prompt", "mode"],
            additionalProperties: false,
          },
        },
        id: { type: "string", description: "Single-task id (shortcut)" },
        prompt: { type: "string", description: "Single-task prompt (shortcut)" },
        mode: {
          type: "string",
          enum: ["research", "coding"],
          description: "Single-task mode (shortcut)",
        },
        ownedPaths: {
          type: "array",
          items: { type: "string" },
          description: "Single-task ownedPaths (shortcut)",
        },
        budget: {
          type: "object",
          properties: {
            maxTurns: { type: "integer", minimum: 1 },
            maxToolCalls: { type: "integer", minimum: 1 },
            maxWallClockMs: { type: "integer", minimum: 1 },
            maxTokens: { type: "integer", minimum: 1 },
          },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
    async execute(args) {
      try {
        if (!coordinator.canDelegate()) {
          return {
            ok: false,
            isError: true,
            content: `delegation depth exceeded (depth=${coordinator.depth}, maxDepth=${coordinator.maxDepth})`,
            data: {
              status: "depth_exceeded",
              depth: coordinator.depth,
              maxDepth: coordinator.maxDepth,
            },
          };
        }

        const subtasks = parseSubtasks(args);
        const batch = await coordinator.delegate(subtasks);

        const payload = {
          ok: batch.ok,
          results: batch.results,
          conflictFiles: batch.conflictFiles,
          usage: batch.usage,
        };

        const fileDiffs = batch.results.flatMap(
          (item) => item.fileDiffs ?? [],
        );

        return {
          ok: batch.ok,
          isError: !batch.ok,
          content: JSON.stringify(payload),
          data: payload as unknown as Record<string, unknown>,
          ...(fileDiffs.length > 0 ? { fileDiffs } : {}),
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

  return [delegateSubtaskTool];
}

export const DELEGATION_TOOL_NAMES = ["delegate_subtask"] as const;
export type DelegationToolName = (typeof DELEGATION_TOOL_NAMES)[number];
