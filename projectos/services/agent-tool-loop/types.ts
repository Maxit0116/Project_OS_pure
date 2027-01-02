import type { CapabilityContext, ToolPermissionRule } from "../../contracts/tool-policy.js";
import type { AgentRunEvent } from "../../contracts/events.js";
import type { ModelToolCall, ModelToolDefinition } from "../../contracts/model-gateway.js";
import type { ThinkingDepth } from "../../contracts/settings.js";
import type { CompactOptions, TokenBudgetConfig } from "./compaction/types.js";
import type { PlanEvent, ReplanPolicy } from "./planning/types.js";
import type { CodeGraphContextToolOptions } from "./context/code-graph-tools.js";
import type {
  AgentToolLoopCheckpointOptions,
  AgentToolLoopCommandSandboxOptions,
  AgentToolLoopDurabilityMeta,
  AgentToolLoopGitSnapshotOptions,
  AgentToolLoopStuckLoopOptions,
  AgentToolLoopSubprocessWatchdogOptions,
  CommandSandboxStrictness,
  ResolvedDurabilityHooks,
} from "./durability/types.js";
import type { CommandSandbox } from "./sandbox/command-sandbox.js";
import type { CommandPolicyDecision } from "./sandbox/command-policy.js";
import type { StuckLoopDiagnosticReport, StuckLoopIntervention } from "./watchdog/types.js";
import type { GitSnapshot, RollbackResult } from "./sandbox/git-snapshot.js";
import type {
  ModelPhase,
  ModelTierRouterConfig,
  PhaseTokenCostAccount,
  PromptCacheTurnTelemetry,
  RunCostBudgetConfig,
} from "./model-tiering/types.js";
import type { TypeScriptSymbolBridge } from "./lsp/typescript-symbol-bridge.js";
import type {
  AgentToolLoopCodingDisciplineOptions,
  CodingDisciplineNudgeKind,
} from "./coding-discipline/types.js";
import type {
  AgentToolLoopPostEditVerifierOptions,
  AgentToolLoopVerifierMetrics,
  CleanContextDiffVerifierResult,
  PostEditVerifierEventPhase,
  VerificationReport,
} from "./verifier/types.js";
import type {
  CleanContextDiagnosisInput,
  CleanContextDiagnosisResult,
} from "./verifier/clean-context-diagnostician.js";
import type {
  CleanContextMidRunCriticInput,
  CleanContextMidRunCriticResult,
} from "./clean-context-mid-run-critic.js";
import type { AgentToolProfile } from "./tool-profile.js";
import {
  FULL_BUILTIN_TOOL_NAMES,
  GOLDEN_TOOL_NAMES,
} from "./tool-profile.js";
import type {
  X2AdoptionCounters,
  X2AdoptionMetrics,
} from "./x2-adoption.js";
import type { LiveSteeringQueue } from "../harness/turn-checkpoint-steering.js";
import type { CapabilityBridgeOptions } from "../harness/x3-capability-bridge.js";
import type { RuntimeCheckOrchestratorOptions } from "../runtime-verifier/index.js";

/** Built-in coding / general-task tool names (legacy full surface). */
export const AGENT_TOOL_LOOP_BUILTIN_NAMES = FULL_BUILTIN_TOOL_NAMES;

export type AgentToolLoopBuiltinName = (typeof AGENT_TOOL_LOOP_BUILTIN_NAMES)[number];

/** V7-1 golden 6-primitive names. */
export const AGENT_TOOL_LOOP_GOLDEN_NAMES = GOLDEN_TOOL_NAMES;
export type AgentToolLoopGoldenName = (typeof AGENT_TOOL_LOOP_GOLDEN_NAMES)[number];

export type { AgentToolProfile };
export type AgentToolLoopEvent =
  | {
      kind: "turn_started";
      turn: number;
      timestamp: string;
    }
  | {
      kind: "turn_completed";
      turn: number;
      timestamp: string;
      latencyMs: number;
      finishReason?: string;
    }
  | {
      kind: "tool_call";
      turn: number;
      callId: string;
      toolName: string;
      arguments: Record<string, unknown>;
      timestamp: string;
    }
  | {
      kind: "tool_result";
      turn: number;
      callId: string;
      toolName: string;
      ok: boolean;
      durationMs: number;
      content: string;
      isError?: boolean;
      timestamp: string;
      /** Optional structured payload (stdout/stderr, diffs, diagnostics). */
      data?: Record<string, unknown>;
    }
  | {
      kind: "file_diff";
      turn: number;
      callId: string;
      path: string;
      beforeSha256?: string;
      afterSha256?: string;
      diff: string;
      backupId?: string;
      timestamp: string;
    }
  | {
      kind: "verification";
      turn: number;
      callId: string;
      ok: boolean;
      summary: string;
      exitCode?: number | null;
      durationMs?: number;
      timestamp: string;
    }
  | {
      kind: "run_event";
      event: AgentRunEvent;
    }
  | {
      kind: "budget";
      reason:
        | "max_turns"
        | "wall_clock"
        | "token_budget"
        | "cost_budget"
        | "soft_token_warning"
        | "soft_cost_warning"
        | "aborted"
        | "completed";
      detail: string;
      timestamp: string;
      tokensUsed?: number;
      costUsd?: number;
    }
  | {
      kind: "plan_updated";
      planEvent: PlanEvent;
      timestamp: string;
    }
  | {
      kind: "compaction";
      compacted: boolean;
      reason: string;
      turn: number;
      timestamp: string;
      goal?: string;
      modifiedFiles?: string[];
      tokenEstimateBefore?: number;
      tokenEstimateAfter?: number;
      generation?: number;
    }
  | {
      kind: "repo_map";
      estimatedTokens: number;
      truncated: boolean;
      fileCount: number;
      directoryCount: number;
      timestamp: string;
    }
  | {
      kind: "checkpoint";
      step: number;
      turn: number;
      timestamp: string;
      completedSideEffectIds?: string[];
      resumed?: boolean;
    }
  | {
      kind: "stuck_loop";
      intervention: StuckLoopIntervention;
      turn: number;
      timestamp: string;
    }
  | {
      kind: "command_sandbox";
      decision: CommandPolicyDecision;
      blocked: boolean;
      command: string;
      timestamp: string;
    }
  | {
      kind: "git_snapshot";
      action: "captured" | "rollback" | "skipped";
      timestamp: string;
      snapshotId?: string;
      commitSha?: string;
      detail?: string;
    }
  | {
      kind: "model_tier";
      turn: number;
      phase: ModelPhase;
      modelId: string;
      provider: string;
      tier: string;
      effort: string;
      usedFallback: boolean;
      fallbackReason?: string;
      timestamp: string;
    }
  | {
      kind: "prompt_cache";
      turn: number;
      phase: ModelPhase;
      prefixHash: string;
      prefixStable: boolean;
      estimatedPrefixTokens: number;
      cacheReadInputTokens?: number;
      cacheCreationInputTokens?: number;
      modelId: string;
      timestamp: string;
    }
  | {
      kind: "subagent_delegation";
      action: "started" | "completed" | "failed" | "conflict" | "cleanup";
      taskId: string;
      childRunId: string;
      mode: "research" | "coding";
      timestamp: string;
      detail?: string;
      changedFiles?: string[];
      conflictFiles?: string[];
    }
  | {
      kind: "coding_discipline";
      nudge: CodingDisciplineNudgeKind;
      turn: number;
      timestamp: string;
    }
  | {
      kind: "post_edit_verifier";
      phase: PostEditVerifierEventPhase;
      turn: number;
      repairRound: number;
      maxRepairRounds: number;
      timestamp: string;
      passed?: boolean;
      verdict?: CleanContextDiffVerifierResult["verdict"];
      summary?: string;
      repairInstructions?: string[];
      report?: VerificationReport;
      critic?: CleanContextDiffVerifierResult;
    }
  | {
      /** Path C V14-1: model tried to finish with zero file edits. */
      kind: "zero_diff_finish_gate";
      turn: number;
      timestamp: string;
      /** 1-based nudge index (capped at zeroDiffNudgeLimit). */
      nudgeIndex: number;
    }
  | {
      /** X9-A: pre-completion requirement coverage gap-check. */
      kind: "requirement_coverage_gate";
      turn: number;
      timestamp: string;
      nudgeIndex: number;
      missing: string[];
    }
  | {
      /** X9-A: dead-end assertion-diff Hypothesis Pivot. */
      kind: "hypothesis_pivot";
      turn: number;
      timestamp: string;
      pivotIndex: number;
      deadEndCount: number;
      expected: string | null;
      received: string | null;
    }
  | {
      /** X10-A: post-green stop guard steering warning. */
      kind: "post_green_stop_guard";
      turn: number;
      timestamp: string;
      warningIndex: number;
      restored: boolean;
    }
  | {
      /** X11-A: dependency-signature hint after import/symbol diagnostics. */
      kind: "import_symbol_diagnostic_hint";
      turn: number;
      timestamp: string;
      hintIndex: number;
      path?: string;
    }
  | {
      /** X14: mid-loop requirement-coverage gap nudge. */
      kind: "mid_loop_coverage_gap";
      turn: number;
      timestamp: string;
      nudgeIndex: number;
      missing: string[];
    }
  | {
      /** X14: TS2307 / TS2552 missing-types pivot. */
      kind: "missing_types_pivot";
      turn: number;
      timestamp: string;
      code: "TS2307" | "TS2552";
      target: string;
      pivotIndex: number;
    }
  | {
      /** X14.1: cross-file single-file tunnel-vision pivot. */
      kind: "cross_file_tunnel_pivot";
      turn: number;
      timestamp: string;
      stuckPath: string;
      pivotIndex: number;
      siblings: string[];
    }
  | {
      /** X14: terminal last-green snapshot restore. */
      kind: "last_green_recovery";
      turn: number;
      timestamp: string;
      restored: boolean;
      stopReason: string;
    };

export interface AgentToolCallRequest {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AgentToolCallResult {
  callId: string;
  toolName: string;
  ok: boolean;
  content: string;
  isError?: boolean;
  durationMs: number;
  data?: Record<string, unknown>;
  fileDiffs?: AgentFileDiffRecord[];
  verification?: AgentVerificationRecord;
}

export interface AgentFileDiffRecord {
  path: string;
  beforeSha256?: string;
  afterSha256?: string;
  diff: string;
  backupId?: string;
}

export interface AgentVerificationRecord {
  ok: boolean;
  summary: string;
  exitCode?: number | null;
  durationMs?: number;
  stdout?: string;
  stderr?: string;
}

export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  /** When true, the loop may run this tool in parallel with other read-only tools. */
  readOnly: boolean;
  execute: (
    args: Record<string, unknown>,
    ctx: AgentToolExecutionContext,
  ) => Promise<AgentToolExecutionOutput>;
}

export interface AgentToolExecutionOutput {
  content: string;
  ok?: boolean;
  isError?: boolean;
  data?: Record<string, unknown>;
  fileDiffs?: AgentFileDiffRecord[];
  verification?: AgentVerificationRecord;
}

export interface AgentToolExecutionContext {
  workspaceRoot: string;
  projectId: string;
  runId: string;
  nodeId: string;
  projectOSRoot: string;
  policy: CapabilityContext;
  permissionRules: readonly ToolPermissionRule[];
  signal?: AbortSignal;
  /** Optional Seatbelt / soft-sandbox ask already resolved for this run. */
  sandboxApprovalResolved?: boolean;
  policyAskResolved?: boolean;
  auditDirectory?: string;
  lspDiagnostics?: LspDiagnosticsProvider;
  /**
   * V5-2 in-process TypeScript LanguageService bridge. When set, lsp_* tools
   * reuse this instance (and skip the process-wide workspace cache).
   */
  typescriptBridge?: TypeScriptSymbolBridge;
  mcpBridge?: McpToolBridge;
  codeGraph?: CodeGraphQueryProvider;
  /**
   * Live durability hooks attached by AgentToolLoopEngine when configured.
   * Tools (run_shell / run_diagnostics) consult these for sandbox + watchdog.
   */
  durability?: {
    commandSandbox?: CommandSandbox;
    subprocessWatchdog?: ResolvedDurabilityHooks["subprocessWatchdog"];
    onCommandSandboxDecision?: (input: {
      decision: CommandPolicyDecision;
      blocked: boolean;
      command: string;
    }) => void;
  };
  /**
   * V8-1: extra read-only toolchain bin dirs (host `projectos/node_modules/.bin`)
   * injected into OsSandboxWrapper PATH for sandboxed bash / shell tools.
   */
  extraReadOnlyBinDirs?: readonly string[];
  /**
   * X2-A: shared adoption telemetry counters (surgical edit / syntax /
   * output compression / steering). Attached by AgentToolLoopEngine when
   * builtins are armed so tools can record without importing the loop.
   */
  x2Adoption?: X2AdoptionCounters;
  /**
   * X4-A / X5-A: protected / do-not-modify paths resolved from the task prompt
   * and optional `AgentToolLoopOptions.protectedPaths`. edit_file / write_file
   * refuse these with a `[PROTECTED_FILE]` error; bash auto-reverts them.
   */
  protectedPaths?: readonly string[];
  /**
   * X14: remaining wall-clock budget (ms) for this run. Bash / run_shell use
   * this to cap each command timeout so a hung probe cannot burn the entire
   * task deadline. Updated by AgentToolLoopEngine at the start of each turn.
   */
  remainingBudgetMs?: number;
}

export interface LspDiagnostic {
  path: string;
  line: number;
  column?: number;
  severity: "error" | "warning" | "info" | "hint";
  message: string;
  source?: string;
  code?: string | number;
}

export interface LspDiagnosticsProvider {
  getDiagnostics(input: {
    workspaceRoot: string;
    paths?: readonly string[];
    signal?: AbortSignal;
  }): Promise<readonly LspDiagnostic[]>;
}

export interface CodeGraphQueryProvider {
  query(input: {
    workspaceRoot: string;
    kind: "lookup" | "symbols_in_file" | "callers" | "callees" | "file_facts";
    name?: string;
    path?: string;
    limit?: number;
  }): Promise<unknown>;
}

export interface McpToolBridge {
  listTools(): Promise<readonly ModelToolDefinition[]>;
  executeTool(input: {
    name: string;
    arguments: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<{ content: string; isError?: boolean }>;
}

export interface AgentModelTurnRequest {
  turn: number;
  systemPrompt: string;
  userPrompt: string;
  messages: AgentLoopMessage[];
  tools: ModelToolDefinition[];
  signal?: AbortSignal;
  /** AG-12: selected coding phase (optional; ignored by legacy models). */
  phase?: ModelPhase;
  /** AG-12: routed model id (optional). */
  modelId?: string;
  /** AG-12: thinking / reasoning effort (optional). */
  effort?: ThinkingDepth;
  /** AG-12: optional max output tokens for this turn. */
  maxOutputTokens?: number;
}

export interface AgentModelTurnUsage {
  inputTokens: number;
  outputTokens: number;
  /** Provider-reported prompt-cache hit tokens (optional). */
  cacheReadInputTokens?: number;
  /** Provider-reported prompt-cache write tokens (optional). */
  cacheCreationInputTokens?: number;
}

export interface AgentModelTurnResponse {
  output: string;
  toolCalls?: AgentToolCallRequest[];
  finishReason?: string;
  usage?: AgentModelTurnUsage;
}

export type AgentLoopMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: AgentToolCallRequest[] }
  | { role: "tool"; toolCallId: string; content: string; isError?: boolean };

export interface AgentToolLoopModel {
  completeTurn(request: AgentModelTurnRequest): Promise<AgentModelTurnResponse>;
}

export interface AgentToolLoopBudget {
  maxTurns?: number;
  maxWallClockMs?: number;
  maxTokens?: number;
  maxToolCalls?: number;
}

export interface AgentToolLoopPlanningOptions {
  /** Defaults to true when the planning object is provided. */
  enabled?: boolean;
  policy?: Partial<ReplanPolicy>;
}

export interface AgentToolLoopCompactionOptions {
  /** Defaults to true when the compaction object is provided. */
  enabled?: boolean;
  budget?: Partial<TokenBudgetConfig>;
  /** Prefer deterministic offline compaction (default true in tests). */
  offline?: boolean;
  llmSummarizer?: CompactOptions["llmSummarizer"];
}

/**
 * Path C V10-4 / V11-1 watermark micro-compactor (prefix-preserving KV-cache).
 * Distinct from AG-05 structured session compaction above.
 * V11-1: on by default in AgentToolLoop (60k/35k watermarks).
 */
export interface AgentToolLoopContextCompactorOptions {
  /** Defaults to true (V11-1). Set false to disable. */
  enabled?: boolean;
  contextWindowTokens?: number;
  highWatermarkRatio?: number;
  lowWatermarkRatio?: number;
  highWatermarkTokens?: number;
  lowWatermarkTokens?: number;
  keepRecentTurns?: number;
  maxToolResultChars?: number;
}

/**
 * V27 Track A — KV-cache-safe long-horizon stale tool-output compaction.
 * Distinct from {@link AgentToolLoopContextCompactorOptions} (watermark
 * micro-compactor) and AG-05 structured session compaction.
 * Enabled by default; opt out via `contextCompaction: false`.
 */
export interface AgentToolLoopContextCompactionOptions {
  /** Defaults to true (V27). Set false to disable. */
  enabled?: boolean;
  /** Estimated-token trigger (default 24_000). */
  tokenThreshold?: number;
  /** Turn-count trigger after the immutable prefix (default 12). */
  turnThreshold?: number;
  /** Keep this many most-recent turns verbatim (default 6). */
  keepRecentTurns?: number;
  /** Only stub read-only tool results ≥ this many chars (default 400). */
  minCharsToCompact?: number;
}

export interface AgentToolLoopRepoMapOptions {
  /** Defaults to true when the repoMap object is provided. */
  enabled?: boolean;
  maxTokens?: number;
  focusPaths?: readonly string[];
  /** Inject into system prompt before turn 1 (default true). */
  injectOnFirstTurn?: boolean;
}

export interface AgentToolLoopCodeGraphToolsOptions {
  /** Defaults to true when the codeGraphTools object is provided. */
  enabled?: boolean;
  toolOptions?: CodeGraphContextToolOptions;
}

export interface AgentToolLoopModelTieringOptions {
  /** Defaults to true when the modelTiering object is provided. */
  enabled?: boolean;
  /** Router config (primaryModelId defaults to "primary" when omitted). */
  router?: Partial<ModelTierRouterConfig> & {
    primaryModelId?: string;
  };
  /** Infer phase from turn / tools / compaction (default true). */
  autoPhase?: boolean;
  /** Force a phase for every turn. */
  phaseOverride?: ModelPhase;
  /** Prompt-cache prefix discipline + telemetry (default true). */
  promptCache?: boolean;
  /** Optional per-run token/cost guardrails (soft warning + hard stop). */
  runBudget?: RunCostBudgetConfig;
  /**
   * Optional factory that resolves a concrete model for a routed selection.
   * When omitted, the loop uses `options.model` for every phase (still emits
   * tier / cache telemetry and applies budget guardrails).
   */
  resolveModel?: (input: {
    modelId: string;
    phase: ModelPhase;
    effort: ThinkingDepth;
  }) => AgentToolLoopModel | undefined | Promise<AgentToolLoopModel | undefined>;
}

/**
 * V5-3 opt-in sub-agent delegation / parallel worktree coordinator.
 * Off by default so existing tests stay unchanged.
 */
export interface AgentToolLoopDelegationOptions {
  /** Defaults to true when the delegation object is provided. */
  enabled?: boolean;
  /**
   * Max concurrent child tasks inside one `delegate_subtask` call.
   * Default: 3.
   */
  maxParallel?: number;
  /**
   * Max nesting depth for delegation. Parent runs at depth 0.
   * Default: 1 (children cannot themselves delegate).
   */
  maxDepth?: number;
  /**
   * Current depth of this run (internal). Parents start at 0; children get
   * parentDepth + 1. Callers should not set this unless nesting deliberately.
   */
  depth?: number;
  /**
   * Optional child model resolver. When omitted, children inherit the parent
   * model instance.
   */
  resolveChildModel?: (task: {
    id: string;
    prompt: string;
    mode: "research" | "coding";
    ownedPaths?: string[];
  }) => AgentToolLoopModel | undefined | Promise<AgentToolLoopModel | undefined>;
  /**
   * Injected child runner (avoids an import cycle with loop-engine).
   * Defaults to the engine's own `run` when omitted.
   */
  runChild?: (
    options: AgentToolLoopOptions,
  ) => Promise<AgentToolLoopResult>;
}

export interface AgentToolLoopOptions {
  workspaceRoot: string;
  projectId: string;
  runId: string;
  /** Semantic / ownership node used for recoverable write authorizations. */
  nodeId?: string;
  projectOSRoot?: string;
  systemPrompt?: string;
  userPrompt: string;
  model: AgentToolLoopModel;
  policy: CapabilityContext;
  permissionRules?: readonly ToolPermissionRule[];
  tools?: AgentToolDefinition[];
  budget?: AgentToolLoopBudget;
  signal?: AbortSignal;
  sandboxApprovalResolved?: boolean;
  policyAskResolved?: boolean;
  auditDirectory?: string;
  lspDiagnostics?: LspDiagnosticsProvider;
  /**
   * Optional pre-built TypeScriptSymbolBridge. When omitted, lsp_* tools
   * lazily create a per-workspace LanguageService (graceful no-op without
   * tsconfig.json).
   */
  typescriptBridge?: TypeScriptSymbolBridge;
  mcpBridge?: McpToolBridge;
  codeGraph?: CodeGraphQueryProvider;
  onEvent?: (event: AgentToolLoopEvent) => void;
  /**
   * When true (default), built-in coding tools are registered automatically.
   * Custom `tools` are merged on top (same name replaces builtin).
   */
  includeBuiltins?: boolean;
  /**
   * V7-1 / V19 tool surface profile.
   * - `golden` (default): 6 orthogonal primitives (read_file, edit_file,
   *   write_file, glob, grep, bash). `code_intel` is opt-in via
   *   {@link enableCodeIntel}.
   * - `full`: legacy ~17-tool advanced surface (LSP, diagnostics, MCP, …).
   */
  toolProfile?: AgentToolProfile;
  /**
   * V19: include `code_intel` on the golden tool surface. Default false —
   * live DeepSeek runs never called it while still paying schema tokens every
   * turn. Inline `[TS Diagnostics]` on edit_file/write_file stay always-on.
   */
  enableCodeIntel?: boolean;
  /**
   * V19/V20/V24/X5-A: dead-end circuit breaker (identical/no-op edit hard-block +
   * repetitive failing / exit-0 no-edit bash pivot + hard-block +
   * command-agnostic zero-edit exit-0 spin guard + failing-test anti-thrash).
   * Default-on when builtins are included; set false to disable.
   */
  deadEndCircuitBreaker?: boolean | {
    enabled?: boolean;
    identicalEditThreshold?: number;
    repetitiveBashThreshold?: number;
    /** V20: hard-block no-edit probe spin after prior pivot (default 5). */
    noEditBashHardBlockThreshold?: number;
    /** V24: soft nudge after N zero-edit exit-0 bash (default 3). */
    zeroEditExit0SoftThreshold?: number;
    /** V24: hard-block zero-edit exit-0 bash at streak (default 5). */
    zeroEditExit0HardThreshold?: number;
    /**
     * X5-A: consecutive identical failing test commands (no intervening
     * source edit) before hard-blocking the next retry (default 2).
     */
    failingCommandHardBlockThreshold?: number;
    /**
     * X5-A: consecutive identical failing-test signatures before
     * hard-blocking the next retry (default 3).
     */
    failingSignatureHardBlockThreshold?: number;
    /**
     * X5-A: max failing-test thrash escalations per run (default 3).
     */
    maxFailingTestEscalations?: number;
  };
  /**
   * V24 Path #3: git-native dead-end rollback checkpoint.
   * Default-on with the dead-end breaker (Path C); set false to disable.
   * At most one mid-run restore of tracked files to the last clean/green
   * write-tree checkpoint when breaker triggers ≥2 or edit→fail cycles ≥3.
   */
  deadEndRollback?: boolean | {
    enabled?: boolean;
    breakerTriggerThreshold?: number;
    editFailCycleThreshold?: number;
  };
  /**
   * V28 Track B: 1-shot clean-context architectural diagnostician after a
   * dead-end rollback. Default-on whenever dead-end rollback is armed; set
   * `false` to keep only the default fresh-start trailing user message.
   * Optional object form supports injectable `diagnose` for tests.
   */
  cleanContextRollbackDiagnosis?:
    | boolean
    | {
        enabled?: boolean;
        timeoutMs?: number;
        /**
         * Injectable diagnostician (unit / loop tests). When omitted, the
         * loop's model is used with `tools: []` and bounded maxOutputTokens.
         */
        diagnose?: (
          input: CleanContextDiagnosisInput,
        ) =>
          | Promise<CleanContextDiagnosisResult>
          | CleanContextDiagnosisResult;
      };
  /**
   * X7-A: Clean-Context Mid-Run Root-Cause Critic. Default-on for builtin
   * coding runs. Fires at most once when oscillation/breaker pressure is
   * high, turn ≥ 12, and tests still fail. Object form supports injectable
   * `critic` + threshold overrides for unit / loop tests.
   */
  cleanContextMidRunCritic?:
    | boolean
    | {
        enabled?: boolean;
        timeoutMs?: number;
        /** Override turn floor (default 12). */
        turnFloor?: number;
        /** Override oscillationBlocks threshold (default 2). */
        oscillationThreshold?: number;
        /** Override deadEndBreakerTriggers threshold (default 3). */
        breakerThreshold?: number;
        /**
         * Injectable critic (unit / loop tests). When omitted, the loop's
         * model is used with a clean messages array (zero prior turns).
         */
        critic?: (
          input: CleanContextMidRunCriticInput,
        ) =>
          | Promise<CleanContextMidRunCriticResult>
          | CleanContextMidRunCriticResult;
      };
  /**
   * Prior conversation messages to continue on this session (multi-turn
   * follow-ups). When set, the loop seeds from these messages and appends
   * `userPrompt` instead of starting a cold system+user transcript.
   */
  sessionMessages?: readonly AgentLoopMessage[];
  /**
   * Opt-in AG-04 Plan-Execute-Replan tools + plan_updated events.
   * Off by default so existing tests stay unchanged.
   */
  planning?: boolean | AgentToolLoopPlanningOptions;
  /**
   * Opt-in AG-05 70%-threshold context compaction between turns.
   * Off by default so existing tests stay unchanged.
   */
  compaction?: boolean | AgentToolLoopCompactionOptions;
  /**
   * Path C V10-4 / V11-1 watermark-based prefix-preserving micro-compactor.
   * V11-1: **on by default** (high=60k, low=35k, keepRecentTurns=4,
   * maxToolResultChars=1600). Pass `false` to disable.
   */
  contextCompactor?: boolean | AgentToolLoopContextCompactorOptions;
  /**
   * V27 Track A — long-horizon stale read-only tool-output compaction
   * (KV-cache prefix preserved). **On by default** (tokenThreshold=24k,
   * turnThreshold=12, keepRecentTurns=6). Pass `false` to disable.
   */
  contextCompaction?: boolean | AgentToolLoopContextCompactionOptions;
  /**
   * Opt-in AG-10 compact Repo Map injection into first-turn context.
   * Off by default so existing tests stay unchanged.
   */
  repoMap?: boolean | AgentToolLoopRepoMapOptions;
  /**
   * Opt-in AG-10 get_symbol_references + get_impact_subgraph tools.
   * Off by default so existing tests stay unchanged.
   */
  codeGraphTools?: boolean | AgentToolLoopCodeGraphToolsOptions;
  /**
   * Opt-in AG-07 durable checkpoint journal + resume.
   * Off by default so existing tests stay unchanged.
   */
  checkpoint?: boolean | AgentToolLoopCheckpointOptions;
  /**
   * Opt-in AG-08 stuck-loop breaker (reflect then halt with stuck_loop).
   * Off by default so existing tests stay unchanged.
   */
  stuckLoop?: boolean | AgentToolLoopStuckLoopOptions;
  /**
   * Opt-in AG-08 subprocess watchdog for run_shell / run_diagnostics.
   * Off by default so existing tests stay unchanged.
   */
  subprocessWatchdog?: boolean | AgentToolLoopSubprocessWatchdogOptions;
  /**
   * Opt-in AG-11 tiered command sandbox for shell tools.
   * Default strictness when enabled: `soft` (non-breaking for typical evals).
   */
  commandSandbox?: boolean | AgentToolLoopCommandSandboxOptions;
  /**
   * Opt-in AG-11 git shadow snapshot + optional rollback-on-failure.
   * Off by default so existing tests stay unchanged.
   */
  gitSnapshot?: boolean | AgentToolLoopGitSnapshotOptions;
  /**
   * Opt-in AG-12 model tiering router + prompt-cache stability + run budget.
   * Off by default so existing tests stay unchanged.
   */
  modelTiering?: boolean | AgentToolLoopModelTieringOptions;
  /**
   * Opt-in V5-3 sub-agent delegation (`delegate_subtask`) + parallel worktree
   * coordinator. Off by default so existing tests stay unchanged.
   */
  delegation?: boolean | AgentToolLoopDelegationOptions;
  /**
   * Path C V13-3 / V15-1 isolated read-only explore subagent (`explore_codebase`).
   * Opt-in (default false) — V14 default-on burned +259k tokens with 0 wins on
   * medium repos; Path C deepseek keeps this off unless `--explore`.
   * When enabled, registers a single delegated tool that runs discovery in a
   * clean child loop and returns only a compact `<explore_report>`.
   */
  enableExploreSubagent?: boolean;
  /**
   * Optional child-model resolver for `explore_codebase` (defaults to parent).
   */
  resolveExploreModel?: (
    question: string,
  ) => AgentToolLoopModel | undefined | Promise<AgentToolLoopModel | undefined>;
  /**
   * V6-3 coding discipline: explore-to-edit budget nudge + pre-finish
   * verification gate. Default-on when builtins are included; set false to
   * disable. Nudges are trailing messages only (prompt-cache prefix untouched).
   */
  codingDiscipline?: boolean | AgentToolLoopCodingDisciplineOptions;
  /**
   * V8-1: extra read-only toolchain bin dirs passed into OsSandboxWrapper
   * (e.g. host `projectos/node_modules/.bin` for temp eval workspaces).
   */
  extraReadOnlyBinDirs?: readonly string[];
  /**
   * V8-2 / V11-1 Git-Native Independent Clean-Context Verifier (`DiffVerifier`).
   * Opt-in post-edit gate: when the coder attempts to stop after ANY workspace
   * change (edit_file / write_file fileDiffs OR git-dirty bash mutations),
   * run deterministic `tsc`/tests (+ optional clean-context critic) and
   * inject a bounded repair prompt on failure (default 1 repair pass).
   * Off by default; coding eval runners enable it explicitly.
   */
  postEditVerifier?: boolean | AgentToolLoopPostEditVerifierOptions;
  /**
   * Path C V14-1 zero-diff finish gate. When true, a premature final answer
   * with zero modified files (and turns remaining) injects one nudge
   * (`zeroDiffNudgeLimit = 1`) instead of accepting the incomplete plan.
   * Opt-in (default false) so unit tests and `deepseek-baseline` stay pure.
   */
  zeroDiffFinishGate?: boolean;
  /**
   * V30 Track A: best-checkpoint rollback gating, time-to-first-edit budget,
   * and pre-finish completion / dirty-test verification gate.
   * Default-on when builtins are included; set false to disable.
   */
  completionAndCheckpointGuard?:
    | boolean
    | {
        enabled?: boolean;
        flatRegressCycleThreshold?: number;
        preFinishMaxRejections?: number;
      };
  /**
   * X10-A / X11-A: Post-Green Stop Guard & Regression Auto-Restore.
   * Default-on when builtins are included. Latches last-green only when
   * official verification exits 0 AND requirement coverage is satisfied.
   * Post-green regressions/hangs inject a steering warning; set
   * `autoRestore: true` to also roll back to the captured last-green
   * snapshot via the git-snapshot helper (or an injectable hook).
   * X11-A: optional `captureSnapshot` / `restoreSnapshot` override the
   * default git-snapshot backends for tests / custom restore paths.
   */
  postGreenStopGuard?:
    | boolean
    | {
        enabled?: boolean;
        autoRestore?: boolean;
        maxWarnings?: number;
        captureSnapshot?: (input: {
          workspaceRoot: string;
          label: string;
        }) =>
          | { id: string; backend?: string }
          | null
          | Promise<{ id: string; backend?: string } | null>;
        restoreSnapshot?: (input: {
          workspaceRoot: string;
          snapshot: { id: string; backend?: string };
        }) => boolean | Promise<boolean>;
      };
  /**
   * X11-A: Dynamic task-scoped prompt & tool-guidance pruning.
   * Default-on when builtins are included. Classifies the domain once at
   * run start and freezes the pruned prefix for the whole run.
   */
  promptDomainPruning?:
    | boolean
    | {
        enabled?: boolean;
        /** Force a domain (tests / callers). */
        domain?:
          | "web-ui"
          | "backend-ts"
          | "polyglot-compiled"
          | "generic";
      };
  /**
   * X11-A: optional callback so the capability bridge can inject bounded
   * `.d.ts` / `.pyi` / `go doc` dependency signatures on import/property
   * diagnostics. Trailing user hint only — never mutates the system prefix.
   * Return `null` / empty to skip injection.
   */
  onImportOrSymbolDiagnostic?: (input: {
    workspaceRoot: string;
    path?: string;
    diagnosticMessage: string;
    query?: string;
    turn: number;
  }) => string | null | undefined | Promise<string | null | undefined>;
  /**
   * X2-A: Turn-1 repo rules/test-command bootstrap (≤600 tokens) folded into
   * the frozen system prefix once. Default-on when builtins are included;
   * set false to disable. Does not mutate the prefix between turns.
   */
  repoBootstrap?:
    | boolean
    | {
        enabled?: boolean;
        maxTokens?: number;
      };
  /**
   * X2-A: X1-C TaskBudgetController soft/hard circuit (alongside existing
   * modelTiering.runBudget). Opt-in. Soft → compact_and_downgrade;
   * hard → pause_for_approval (budget_exhausted).
   */
  x2TaskBudget?:
    | boolean
    | {
        softTokenLimit: number;
        hardTokenLimit: number;
        softCostUsd: number;
        hardCostUsd: number;
      };
  /**
   * X2-A: opt-in TurnCheckpointManager (git stash-create time-machine).
   * Off by default — does not replace V30 CompletionAndCheckpointGuard.
   */
  turnCheckpoints?: boolean;
  /**
   * X2-A: opt-in LiveSteeringQueue (or a caller-owned queue instance).
   * Drained as trailing user messages after tool calls. Off by default.
   */
  liveSteering?: boolean | LiveSteeringQueue;
  /**
   * Path C V23: mutable per-run routing signal bag updated live by the loop
   * (dead-end breaker, DiffVerifier / specVerifier catches, touched source
   * files). Owned by the caller — never shared across concurrent tasks.
   * Heterogeneous routers read this via `resolveContext` each turn.
   */
  routeSignals?: AgentToolLoopRouteSignals;
  /**
   * X4-A / X5-A: optional explicit protected / do-not-modify paths (merged with
   * paths extracted from `userPrompt`, e.g. "do not modify package.json").
   * edit_file / write_file refuse these with `[PROTECTED_FILE]`; bash
   * mutations are auto-reverted with a `[PROTECTED_FILE] Reverted…` notice.
   */
  protectedPaths?: readonly string[];
  /**
   * X5-A: optional override for the external apply-backups scratch root
   * (default `os.tmpdir()/projectos-apply-backups/<repo-hash>`). Keeps
   * `.projectos/apply-backups` out of the target git working tree.
   */
  applyBackupsRoot?: string;
  /**
   * X6-A: wire X5-D `applyAdaptiveTurnPressure` into the live loop before
   * each model call once turn/context pressure crosses 60%/65%. Default-on
   * for builtin coding runs; set false to disable. System prefix stays
   * byte-identical (`cachePrefixStable = 100%`).
   */
  adaptiveTurnPressure?:
    | boolean
    | {
        enabled?: boolean;
        /** Override context token budget used for pressure detection. */
        contextTokenBudget?: number;
      };
  /**
   * X6-A: lazy `createCapabilityBridge` wiring (Turn-1 experience, SymbolGraph
   * pivots, pre-finish RuntimeVerifier). Default-on for builtin coding runs;
   * set false to disable. Bridge errors never crash the loop.
   */
  capabilityBridge?:
    | boolean
    | {
        enabled?: boolean;
        /** Optional injectable bridge options (tests / custom hooks). */
        bridgeOptions?: Omit<CapabilityBridgeOptions, "workspaceRoot">;
        /** Optional live RuntimeCheckOrchestrator spec for pre-finish verify. */
        runtimeVerifyCheck?: RuntimeCheckOrchestratorOptions;
      };
  /**
   * X6-A: A→B→A edit-oscillation + single-file tunnel-vision breaker.
   * Default-on for builtin coding runs; set false to disable.
   */
  editOscillationBreaker?: boolean;
}

/**
 * Live runtime escalation signals for heterogeneous tiered routing (V23).
 * Matches {@link RouteSignalState} from the harness model-router without
 * importing that module (avoids a types cycle).
 */
export interface AgentToolLoopRouteSignals {
  deadEndBreakerTriggers: number;
  specVerifierCatch: boolean;
  diffVerifierFailures: number;
  touchedSourceFiles: Set<string>;
  errorsOrRetries: number;
}

export interface AgentToolLoopTurnRecord {
  turn: number;
  startedAt: string;
  completedAt: string;
  latencyMs: number;
  assistantOutput: string;
  finishReason?: string;
  usage?: AgentModelTurnUsage;
  toolCalls: AgentToolCallResult[];
  fileDiffs: AgentFileDiffRecord[];
  verifications: AgentVerificationRecord[];
  /** AG-12 phase used for this turn (when modelTiering enabled). */
  phase?: ModelPhase;
  modelId?: string;
}

export interface AgentToolLoopTieringMetrics {
  promptCache?: {
    turns: number;
    stableTransitions: number;
    unstableTransitions: number;
    uniquePrefixHashes: number;
    totalCacheReadInputTokens: number;
    totalCacheCreationInputTokens: number;
    telemetry: PromptCacheTurnTelemetry[];
  };
  phaseAccounts?: PhaseTokenCostAccount[];
  estimatedCostUsd?: number;
}

export interface AgentToolLoopResult {
  runId: string;
  projectId: string;
  workspaceRoot: string;
  status: "completed" | "budget_exhausted" | "aborted" | "failed";
  finalOutput: string;
  turns: AgentToolLoopTurnRecord[];
  events: AgentToolLoopEvent[];
  fileDiffs: AgentFileDiffRecord[];
  verifications: AgentVerificationRecord[];
  usage: {
    inputTokens: number;
    outputTokens: number;
    toolCalls: number;
    cacheReadInputTokens?: number;
    cacheCreationInputTokens?: number;
    estimatedCostUsd?: number;
  };
  startedAt: string;
  completedAt: string;
  durationMs: number;
  /**
   * Canonical V15-1 reasons: `completed` | `max_turns` | `budget_exceeded` |
   * `aborted` | `error` (plus diagnostic aliases like `wall_clock`).
   * Token-budget exhaustion uses `budget_exceeded` (KV-cache-aware ceiling).
   */
  stopReason: string;
  error?: string;
  /** Present when durability hooks were armed for this run. */
  durability?: AgentToolLoopDurabilityMeta;
  /** AG-12 metrics when modelTiering was enabled. */
  tiering?: AgentToolLoopTieringMetrics;
  /**
   * Full conversation transcript after this run — pass back as
   * `sessionMessages` on the next follow-up to preserve multi-turn continuity.
   */
  messages?: AgentLoopMessage[];
  /** Resolved tool profile used for this run. */
  toolProfile?: AgentToolProfile;
  /**
   * Present whenever `postEditVerifier` was configured for the run
   * (even if checksRun is 0 because no workspace mutation occurred).
   */
  verifierMetrics?: AgentToolLoopVerifierMetrics;
  /**
   * Aggregate token/tool usage from isolated explore_codebase child loops
   * (Path C V13-3). Absent when explore was never enabled or never called.
   */
  subagentUsage?: {
    inputTokens: number;
    outputTokens: number;
    toolCalls: number;
    turns: number;
    durationMs: number;
    exploreCalls: number;
  };
  /**
   * Path C V14-1: how many zero-diff finish nudges were injected this run
   * (0 when the gate is off or never triggered; capped at 1).
   */
  zeroDiffNudgesTriggered?: number;
  /**
   * V21: how many dead-end circuit-breaker pivots / hard-blocks fired this run.
   */
  deadEndBreakerTriggers?: number;
  /**
   * V24 Path #3: how many git-native dead-end rollbacks ran this run (0 or 1).
   */
  deadEndRollbacks?: number;
  /**
   * V26: which dead-end rollback backend was armed for this run
   * (`git` | `snapshot` | `disabled`). Present whenever dead-end rollback
   * is configured, even if `deadEndRollbacks` stayed 0.
   */
  rollbackBackend?: "git" | "snapshot" | "disabled";
  /**
   * V28 Track B: true when the clean-context architectural diagnostician
   * produced a usable pivot plan that was injected into the trailing
   * rollback user message. Additive / optional.
   */
  rollbackDiagnosisUsed?: boolean;
  /**
   * V21: how many behavioral-verification nudges were injected this run
   * (syntax-only DiffVerifier → runtime probe; capped at 1).
   */
  behavioralNudges?: number;
  /**
   * V21 Path #4: Independent Clean-Context SPEC/Contract Verifier counters.
   */
  specVerifier?: {
    checks: number;
    catches: number;
    repairs: number;
  };
  /**
   * V27 Track A: how many stale read-only tool outputs were compacted this run
   * (additive / optional so existing callers never break).
   */
  compactedToolOutputs?: number;
  /**
   * V27 Track A: total characters removed by long-horizon tool-output stubs.
   */
  compactedCharsSaved?: number;
  /**
   * V30 Track A: how many times a best-checkpoint (non-empty-HEAD) restore
   * ran instead of wiping to the empty/clean baseline.
   */
  bestCheckpointRestores?: number;
  /**
   * V30 Track A: time-to-first-edit / post-rollback zero-edit nudge count.
   */
  zeroEditGuardTriggers?: number;
  /**
   * V30 Track A: pre-finish completion gate rejections (capped at 2 / run).
   */
  preFinishGateTriggers?: number;
  /**
   * X9-A: pre-completion requirement coverage gap-check nudges (capped 1–2).
   */
  requirementCoverageNudges?: number;
  /**
   * X9-A: dead-end assertion-diff Hypothesis Pivot injections (capped 2).
   */
  hypothesisPivots?: number;
  /**
   * X10-A: post-green stop-guard steering warnings injected this run.
   */
  postGreenStopWarnings?: number;
  /**
   * X10-A: post-green last-green snapshot restores this run.
   */
  postGreenRestores?: number;
  /**
   * X10-A: parallel read-only tool batches executed this run.
   */
  parallelReadBatches?: number;
  /**
   * X10-A: individual read-only tool calls inside parallel batches.
   */
  parallelReadCalls?: number;
  /**
   * X11-A: task domain selected once at run start for prompt pruning.
   */
  promptDomain?: "web-ui" | "backend-ts" | "polyglot-compiled" | "generic";
  /**
   * X11-A: characters omitted from the full static domain guidance catalog
   * (system + tool appendices) after task-scoped pruning.
   */
  prunedPromptCharsSaved?: number;
  /**
   * X11-A: how many import/symbol diagnostic signature hints were injected.
   */
  importSymbolDiagnosticHints?: number;
  /**
   * X14: mid-loop requirement-coverage gap nudges (capped 2).
   */
  midLoopCoverageNudges?: number;
  /**
   * X14: post-green ad-hoc / probe failure wrap-up nudges.
   */
  postGreenAdhocNudges?: number;
  /**
   * X14: terminal last-green snapshot restores (timeout / abort / max_turns).
   */
  lastGreenTerminalRestores?: number;
  /**
   * X14: TS2307 / TS2552 missing-types pivot hints injected this run.
   */
  missingTypesPivots?: number;
  /**
   * X14 / X14.1: true when terminal last-green snapshot restore ran.
   */
  lastGreenRestored?: boolean;
  /**
   * X14.1: cross-file single-file tunnel-vision pivot nudges injected.
   */
  crossFileTunnelPivots?: number;
  /**
   * X2-A: adoption metrics for X1 harness wiring (surgical edit, syntax
   * guard, output compression, prompt-cache stability, steering).
   */
  x2Adoption?: X2AdoptionMetrics;
  /**
   * X6-A / X5-D: adaptive late-turn compaction counters (live loop wiring).
   */
  adaptiveComped?: number;
  adaptiveCharsSaved?: number;
  /**
   * X6-A: true when every adaptive pass left the system prefix byte-identical.
   * Reported as a boolean; callers treat `true` as `cachePrefixStable = 100%`.
   */
  cachePrefixStable?: boolean;
  /**
   * X6-A / X5-C: how many pre-finish RuntimeVerifier invocations actually ran
   * (applicable server/SSE/HTTP path changes only).
   */
  runtimeVerifyTriggers?: number;
  /**
   * X6-A / X5-C: how many mid-run SymbolGraph impacted-symbol pivots ran.
   */
  symbolGraphPivots?: number;
  /**
   * X6-A: how many A→B→A edit-oscillation blocks were injected.
   */
  oscillationBlocks?: number;
  /**
   * X6-A: how many single-file tunnel-vision reminders were injected.
   */
  tunnelVisionNudges?: number;
  /**
   * X7-A: how many Clean-Context Mid-Run Root-Cause Critic injections ran
   * (hard-capped at 1 per run).
   */
  cleanContextCriticTriggers?: number;
}

export type {
  ModelToolCall,
  ModelToolDefinition,
  CapabilityContext,
  ToolPermissionRule,
  AgentToolLoopCheckpointOptions,
  AgentToolLoopStuckLoopOptions,
  AgentToolLoopSubprocessWatchdogOptions,
  AgentToolLoopCommandSandboxOptions,
  AgentToolLoopGitSnapshotOptions,
  AgentToolLoopDurabilityMeta,
  CommandSandboxStrictness,
  CommandPolicyDecision,
  StuckLoopDiagnosticReport,
  StuckLoopIntervention,
  AgentToolLoopCodingDisciplineOptions,
  CodingDisciplineNudgeKind,
  AgentToolLoopPostEditVerifierOptions,
  AgentToolLoopVerifierMetrics,
  VerificationReport,
  CleanContextDiffVerifierResult,
  GitSnapshot,
  RollbackResult,
};
