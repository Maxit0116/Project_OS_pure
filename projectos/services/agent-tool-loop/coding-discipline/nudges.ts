/**
 * Deterministic explore-to-edit + pre-finish verification nudges.
 *
 * Injected as trailing user/system messages — never into the cached system
 * prompt prefix.
 */

import { isSourcePath, isTestPath } from "../tools/select-impacted-tests.js";
import type {
  AgentToolCallResult,
  AgentToolLoopEvent,
} from "../types.js";
import type {
  AgentToolLoopCodingDisciplineOptions,
  CodingDisciplineNudgeKind,
  CodingDisciplineResolveInput,
  CodingDisciplineState,
} from "./types.js";

/** Tools that count as post-edit verification / diagnostics. */
export const VERIFICATION_TOOL_NAMES = new Set([
  "run_command",
  "run_shell",
  "bash",
  "run_diagnostics",
  "lsp_diagnostics",
  "select_impacted_tests",
]);

export const EXPLORE_TO_EDIT_NUDGE =
  "Turn-budget reminder: ≥50% of maxTurns used with no file edits yet. " +
  "Synthesize your findings and apply the concrete code edit now — " +
  "do not continue open-ended exploration.";

export const PRE_FINISH_VERIFICATION_NUDGE =
  "Pre-finish check: you edited source files but have not run tests/diagnostics " +
  "since the last edit. Before finishing, verify with bash (tests/tsc), " +
  "run_diagnostics, lsp_diagnostics, or select_impacted_tests, and ensure " +
  "required test updates are complete.";

export interface ResolvedCodingDiscipline {
  enabled: boolean;
  exploreToEditNudge: boolean;
  preFinishVerificationNudge: boolean;
}

export function resolveCodingDiscipline(
  input: CodingDisciplineResolveInput,
): ResolvedCodingDiscipline {
  const raw = input.codingDiscipline;
  // Default-on for the builtin coding path unless explicitly disabled.
  const defaultEnabled = input.includeBuiltins !== false;

  if (raw === false) {
    return {
      enabled: false,
      exploreToEditNudge: false,
      preFinishVerificationNudge: false,
    };
  }

  if (raw === undefined) {
    return {
      enabled: defaultEnabled,
      exploreToEditNudge: defaultEnabled,
      preFinishVerificationNudge: defaultEnabled,
    };
  }

  if (raw === true) {
    return {
      enabled: true,
      exploreToEditNudge: true,
      preFinishVerificationNudge: true,
    };
  }

  const opts = raw as AgentToolLoopCodingDisciplineOptions;
  const enabled = opts.enabled !== false;
  return {
    enabled,
    exploreToEditNudge: enabled && opts.exploreToEditNudge !== false,
    preFinishVerificationNudge:
      enabled && opts.preFinishVerificationNudge !== false,
  };
}

export function createCodingDisciplineState(): CodingDisciplineState {
  return {
    editCount: 0,
    sourceEditCount: 0,
    verifiedAfterLastSourceEdit: false,
    exploreToEditNudgeInjected: false,
    preFinishNudgeInjectedForEditCycle: false,
  };
}

export function isVerificationToolName(name: string): boolean {
  return VERIFICATION_TOOL_NAMES.has(name);
}

export function isSourceEditPath(path: string): boolean {
  return isSourcePath(path) && !isTestPath(path);
}

/**
 * Turns already completed before the upcoming model call.
 * Trigger when consumed ≥ 50% of maxTurns.
 */
export function shouldInjectExploreToEditNudge(input: {
  enabled: boolean;
  state: CodingDisciplineState;
  turnsCompleted: number;
  maxTurns: number;
}): boolean {
  if (!input.enabled) return false;
  if (input.state.exploreToEditNudgeInjected) return false;
  if (input.state.editCount > 0) return false;
  if (input.maxTurns <= 0) return false;
  return input.turnsCompleted >= input.maxTurns * 0.5;
}

/**
 * Model attempted a final (no-tool) response after source edits without
 * verification, and at least one turn remains.
 */
export function shouldInjectPreFinishVerificationNudge(input: {
  enabled: boolean;
  state: CodingDisciplineState;
  turn: number;
  maxTurns: number;
  toolCallCount: number;
}): boolean {
  if (!input.enabled) return false;
  if (input.toolCallCount > 0) return false;
  if (input.state.sourceEditCount <= 0) return false;
  if (input.state.verifiedAfterLastSourceEdit) return false;
  if (input.state.preFinishNudgeInjectedForEditCycle) return false;
  // Turns remain after this one.
  return input.turn < input.maxTurns;
}

export function observeToolResultsForDiscipline(
  state: CodingDisciplineState,
  results: readonly AgentToolCallResult[],
): void {
  let sawSourceEdit = false;
  let sawAnyEdit = false;
  let sawVerification = false;

  for (const result of results) {
    if (result.ok && result.fileDiffs && result.fileDiffs.length > 0) {
      sawAnyEdit = true;
      for (const diff of result.fileDiffs) {
        if (isSourceEditPath(diff.path)) {
          sawSourceEdit = true;
        }
      }
    }
    if (isVerificationToolName(result.toolName)) {
      // Count attempted verification even on soft failure — the model did
      // the verification step; another nudge would just loop.
      sawVerification = true;
    }
  }

  if (sawAnyEdit) {
    state.editCount += 1;
  }
  if (sawSourceEdit) {
    state.sourceEditCount += 1;
    state.verifiedAfterLastSourceEdit = false;
    state.preFinishNudgeInjectedForEditCycle = false;
  }
  if (sawVerification && state.sourceEditCount > 0) {
    state.verifiedAfterLastSourceEdit = true;
  }
}

export function markExploreToEditInjected(state: CodingDisciplineState): void {
  state.exploreToEditNudgeInjected = true;
}

export function markPreFinishVerificationInjected(
  state: CodingDisciplineState,
): void {
  state.preFinishNudgeInjectedForEditCycle = true;
}

export function nudgeMessageFor(kind: CodingDisciplineNudgeKind): string {
  return kind === "explore_to_edit"
    ? EXPLORE_TO_EDIT_NUDGE
    : PRE_FINISH_VERIFICATION_NUDGE;
}

export function codingDisciplineEvent(input: {
  kind: CodingDisciplineNudgeKind;
  turn: number;
  timestamp: string;
}): Extract<AgentToolLoopEvent, { kind: "coding_discipline" }> {
  return {
    kind: "coding_discipline",
    nudge: input.kind,
    turn: input.turn,
    timestamp: input.timestamp,
  };
}
