/**
 * V8-2 Git-Native Independent Clean-Context Verifier (`DiffVerifier`) types.
 *
 * Deterministic workspace verification + optional LLM clean-context critic.
 * Opt-in via AgentToolLoopOptions.postEditVerifier.
 */

import type { AgentToolLoopModel } from "../types.js";
import type { ModelTierRouter } from "../model-tiering/router.js";
import type { SpecReviewer } from "./spec-verifier.js";

/** Structured typecheck / compiler diagnostic captured by the gate. */
export interface VerificationTypecheckError {
  path: string;
  line: number;
  column: number;
  code?: string;
  message: string;
  severity: "error" | "warning" | "info" | "hint";
}

/** Structured test failure captured by the gate. */
export interface VerificationTestFailure {
  path?: string;
  line?: number;
  name?: string;
  message: string;
  raw?: string;
}

export interface DiffSummary {
  /** Workspace-relative changed paths (sorted, unique). */
  changedFiles: string[];
  /** Unified diff text (may be truncated). */
  unifiedDiff: string;
  truncated: boolean;
  /** Where the summary came from. */
  source: "git" | "workspace_fallback";
}

/**
 * Structured report from {@link runWorkspaceVerification}.
 * Zero LLM cost — deterministic only.
 */
export interface VerificationReport {
  passed: boolean;
  typecheckErrors: VerificationTypecheckError[];
  testFailures: VerificationTestFailure[];
  diffSummary: DiffSummary;
  durationMs: number;
  /** True when typecheck was skipped (no tsconfig / unavailable). */
  typecheckSkipped?: boolean;
  /** True when tests were skipped (not configured / unavailable). */
  testsSkipped?: boolean;
  /**
   * V20: True when only syntax-level checks ran (e.g. `node --check`) in a
   * JS/ESM workspace without executable tests — not full behavioral
   * verification. Completion gating must still require a runtime probe or
   * workspace tests after the final edit.
   */
  behavioralIncomplete?: boolean;
  /** Optional human-readable notes (timeouts, skipped steps). */
  notes?: string[];
}

export type DiffVerifierVerdict = "approve" | "needs_repair";

export interface CleanContextDiffVerifierResult {
  verdict: DiffVerifierVerdict;
  /** Concise actionable repairs: exact file, line, error, missing criteria. */
  repairInstructions: string[];
  /** Raw model output (truncated) for telemetry / debugging. */
  rawOutput?: string;
  /** Model id used for the critic turn (when routed). */
  modelId?: string;
  durationMs: number;
}

export interface CleanContextDiffVerifierInput {
  /** Original task requirements (user prompt). */
  taskRequirements: string;
  /** Unified diff + changed-file summary. */
  diffSummary: DiffSummary;
  /** Deterministic verification report. */
  report: VerificationReport;
  signal?: AbortSignal;
}

/** Injectable command runner for deterministic verification (tests). */
export type VerificationCommandRunner = (input: {
  workspaceRoot: string;
  command: string;
  args: readonly string[];
  timeoutMs: number;
  signal?: AbortSignal;
}) => Promise<{
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut?: boolean;
}>;

export interface RunWorkspaceVerificationOptions {
  workspaceRoot: string;
  /** Override changed-file / diff collection (tests / non-git fallback). */
  fallbackDiffs?: readonly { path: string; diff: string }[];
  /** When true (default), run `tsc --noEmit` if tsconfig exists. */
  typecheck?: boolean;
  /**
   * When true, attempt targeted/project tests.
   * Default true when `testCommand` is set or auto-detected.
   */
  runTests?: boolean;
  /**
   * Explicit test argv (e.g. `["node","--experimental-strip-types","--test","test.ts"]`).
   * When omitted, auto-detect `test.ts` / package.json / vitest.
   */
  testCommand?: readonly string[];
  /**
   * Explicit absolute path to a `tsc` binary / JS entry (V9-1).
   * Preferred after the workspace-local `node_modules` candidates.
   */
  tscBinPath?: string;
  /**
   * Extra host toolchain `node_modules/.bin` dirs to search for `tsc`
   * when the temp workspace has no local install (V9-1).
   */
  extraReadOnlyBinDirs?: readonly string[];
  /** Wall-clock budget for each subprocess (default 15s). */
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Max unified-diff characters retained in the report (default 48k). */
  maxDiffChars?: number;
  /** Injectable runner (unit tests). */
  runner?: VerificationCommandRunner;
  /**
   * Path C V17: skip redundant identical passing `tsc`/test re-runs when the
   * workspace fingerprint is unchanged. Default **true**. Set false in unit
   * tests that assert every command invocation.
   */
  verificationCache?: boolean;
  /** Optional injectable cache (defaults to the process-shared cache). */
  cache?: {
    lookup: (input: {
      workspaceRoot: string;
      fingerprintDigest: string;
      commandDigest: string;
    }) => VerificationReport | null;
    save: (
      input: {
        workspaceRoot: string;
        fingerprintDigest: string;
        commandDigest: string;
      },
      report: VerificationReport,
    ) => void;
  };
}

export interface AgentToolLoopPostEditVerifierOptions {
  /** Defaults to true when the postEditVerifier object is provided. */
  enabled?: boolean;
  /**
   * Max repair rounds after a failed deterministic gate or clean-context
   * `needs_repair`. Default 2. Caps infinite repair loops.
   */
  maxRepairRounds?: number;
  /** Run `tsc --noEmit` when tsconfig exists (default true). */
  typecheck?: boolean;
  /** Run configured/auto-detected tests (default true). */
  runTests?: boolean;
  /** Explicit test argv when auto-detect is insufficient. */
  testCommand?: readonly string[];
  /**
   * Explicit absolute `tsc` path for temp workspaces without local
   * `node_modules` (V9-1). Forwarded to {@link runWorkspaceVerification}.
   */
  tscBinPath?: string;
  /**
   * Extra host `node_modules/.bin` dirs searched for `tsc` (V9-1).
   * Merged with AgentToolLoopOptions.extraReadOnlyBinDirs at call sites.
   */
  extraReadOnlyBinDirs?: readonly string[];
  /**
   * Optional LLM clean-context critic after a green deterministic gate.
   * Default false (zero extra LLM cost when types+tests are clean).
   * Set true for coding evals that need requirement-coverage review.
   */
  cleanContextCritic?: boolean;
  /** Per-subprocess timeout (default 15_000). */
  timeoutMs?: number;
  /**
   * Optional critic model override. When omitted and modelTiering is armed,
   * uses the router's `verifier` tier via `resolveCriticModel`.
   */
  criticModel?: AgentToolLoopModel;
  /**
   * Resolve a critic model from the verifier tier selection.
   * Preferred when modelTiering is enabled.
   */
  resolveCriticModel?: (input: {
    modelId: string;
    phase: "verifier";
  }) => AgentToolLoopModel | undefined | Promise<AgentToolLoopModel | undefined>;
  /** Injectable deterministic gate (unit tests). */
  runVerification?: (
    options: RunWorkspaceVerificationOptions,
  ) => Promise<VerificationReport>;
  /** Injectable clean-context critic (unit tests). */
  reviewDiff?: (
    input: CleanContextDiffVerifierInput,
  ) => Promise<CleanContextDiffVerifierResult>;
  /**
   * V21 Path #4: Independent Clean-Context SPEC/Contract Verifier.
   * Default **true** when postEditVerifier is armed — runs at most once on
   * completion when DiffVerifier had no automated test suite (`testsSkipped`).
   * Set false to disable. Zero cost when unit tests already ran.
   */
  specVerifier?: boolean;
  /**
   * Injectable SPEC reviewer (deterministic unit tests / offline mocks).
   * When omitted, uses the coding/critic model and gracefully no-ops if the
   * response is unparseable (mock ScriptedModel safe).
   */
  specReviewer?: SpecReviewer;
}

export interface ResolvedPostEditVerifier {
  enabled: boolean;
  maxRepairRounds: number;
  typecheck: boolean;
  runTests: boolean;
  testCommand?: readonly string[];
  tscBinPath?: string;
  extraReadOnlyBinDirs?: readonly string[];
  cleanContextCritic: boolean;
  /** V21: SPEC/contract verifier (default on when postEditVerifier armed). */
  specVerifier: boolean;
  timeoutMs: number;
  criticModel?: AgentToolLoopModel;
  resolveCriticModel?: AgentToolLoopPostEditVerifierOptions["resolveCriticModel"];
  runVerification?: AgentToolLoopPostEditVerifierOptions["runVerification"];
  reviewDiff?: AgentToolLoopPostEditVerifierOptions["reviewDiff"];
  specReviewer?: AgentToolLoopPostEditVerifierOptions["specReviewer"];
}

export interface PostEditVerifierState {
  repairRoundsUsed: number;
}

/**
 * Always attached to AgentToolLoopResult when postEditVerifier is configured,
 * even if checksRun stays 0 (gate never fired).
 */
export interface AgentToolLoopVerifierMetrics {
  checksRun: number;
  failuresCaught: number;
  repairsSucceeded: number;
  tscSkippedCount: number;
}

/** Event payload emitted on the AgentToolLoop trajectory. */
export type PostEditVerifierEventPhase =
  | "deterministic"
  | "clean_context"
  | "spec_contract"
  | "repair_injected"
  | "approved";

export interface PostEditVerifierEventDetail {
  phase: PostEditVerifierEventPhase;
  turn: number;
  repairRound: number;
  maxRepairRounds: number;
  report?: VerificationReport;
  critic?: CleanContextDiffVerifierResult;
  repairInstructions?: string[];
}

/** Optional router handle for CleanContextDiffVerifier construction. */
export interface CleanContextDiffVerifierDeps {
  /** Primary / fallback model used when no verifier-tier model resolves. */
  model: AgentToolLoopModel;
  /** Optional ModelTierRouter — when present, routes phase=`verifier`. */
  router?: ModelTierRouter;
  resolveModel?: (input: {
    modelId: string;
    phase: "verifier";
  }) => AgentToolLoopModel | undefined | Promise<AgentToolLoopModel | undefined>;
}
