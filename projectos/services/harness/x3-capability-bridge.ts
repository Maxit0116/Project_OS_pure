/**
 * Milestone X3-C / X5-C / X11-B — Unified Harness Capability Bridge.
 *
 * Zero-overhead lazy facade that bridges:
 *   - services/code-intel (SymbolGraph + HybridRagIndex + LspPool)
 *   - services/code-intel X10-B (impact-cone tests, dependency signatures,
 *     IncrementalSymbolCache)
 *   - services/runtime-verifier (PTY + Playwright/HTTP/SSE smoke checks)
 *   - services/harness/mcp-hotplug (project `.mcp.json` hot-reload)
 *   - services/next-gen-bot/adr-memory-sync (preference card + ADR staleness)
 *   - services/harness/experience-compounding-hook (repo-scoped Turn-1 lessons)
 *
 * Subsystems construct only on first use. `dispose()` tears down the LSP pool
 * and drops MCP registry / process handles. Never logs secret values.
 */

import {
  HybridRagIndex,
  IncrementalSymbolCache,
  LspPool,
  SymbolGraph,
  estimateTokens,
  lookupDependencySignature as lookupDependencySignatureImpl,
  selectImpactedTests,
  type CodeSymbol,
  type DependencySignatureLookupOptions,
  type DependencySignatureLookupResult,
  type HybridRagIndexStats,
  type ImpactConeOptions,
  type ImpactConeResult,
  type IncrementalSymbolCacheOptions,
  type IncrementalSyncStats,
  type LspLocation,
  type LspPoolOptions,
  type LspQueryResult,
  type RagHit,
  type SymbolGraphIndexStats,
  type SymbolReference,
} from "../code-intel/index.js";
import {
  RUNTIME_FAILURE_DIAGNOSTIC_MAX_TOKENS,
  RUNTIME_REPORT_SUMMARY_MAX_CHARS,
  RuntimeCheckOrchestrator,
  estimateRuntimeDiagnosticTokens,
  formatRuntimeFailureDiagnostic,
  runRuntimeSelfCheck,
  shouldVerifyRuntimeForChanges,
  type RuntimeCheckOrchestratorOptions,
  type RuntimeVerificationReport,
} from "../runtime-verifier/index.js";
import {
  buildCompactPreferenceCard,
  DEFAULT_PREFERENCE_CARD_MAX_TOKENS,
  estimatePreferenceTokens,
  reconcileMemoryStaleness,
  type AdrDecisionRecord,
  type CodingPreference,
  type ReconcileMemoryStalenessResult,
} from "../next-gen-bot/adr-memory-sync.js";
import {
  createMcpHotplugRegistry,
  discoverProjectMcpConfig,
  redactSecretsInText,
  safeServerSummary,
  type McpConfigDiff,
  type McpDiscoveredConfig,
  type McpHotplugDiscoverOptions,
  type McpHotplugRegistry,
  type McpHotplugRegistrySnapshot,
  type McpSecurityPolicy,
} from "./mcp-hotplug.js";
import {
  DEFAULT_REPO_LESSON_STORE_RELPATH,
  estimateRepoLessonTokens,
  getTurnOneRepoExperience as recallTurnOneRepoExperience,
  recordRunExperience as persistRunExperience,
  type RecallRepoLessonsResult,
  type RecordVerifiedRunLessonResult,
  type RunExperienceSummary,
} from "./experience-compounding-hook.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export const CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS =
  RUNTIME_REPORT_SUMMARY_MAX_CHARS;

export interface CapabilityBridgeCodeIntelHooks {
  createSymbolGraph?: (workspaceRoot: string) => SymbolGraph;
  createHybridRagIndex?: (
    workspaceRoot: string,
    graph: SymbolGraph,
  ) => HybridRagIndex;
  createLspPool?: (workspaceRoot: string, graph: SymbolGraph) => LspPool;
  /** X11-B: injectable IncrementalSymbolCache factory (tests). */
  createIncrementalSymbolCache?: (
    workspaceRoot: string,
    graph: SymbolGraph,
  ) => IncrementalSymbolCache;
  /** X11-B: injectable impact-cone selector (tests). */
  selectImpactConeTests?: (
    changedFiles: readonly string[],
    graph: SymbolGraph,
    options?: ImpactConeOptions,
  ) => ImpactConeResult;
  /** X11-B: injectable dependency signature lookup (tests). */
  lookupDependencySignature?: (
    options: DependencySignatureLookupOptions,
  ) => DependencySignatureLookupResult;
}

export interface CapabilityBridgeRuntimeHooks {
  runRuntimeSelfCheck?: (
    spec: RuntimeCheckOrchestratorOptions,
  ) => Promise<RuntimeVerificationReport>;
}

export interface CapabilityBridgeExperienceHooks {
  getTurnOneRepoExperience?: typeof recallTurnOneRepoExperience;
  recordRunExperience?: typeof persistRunExperience;
}

export const IMPACTED_SYMBOLS_CONTEXT_MAX_TOKENS = 150;
export const TURN_ONE_REPO_EXPERIENCE_MAX_TOKENS = 120;
export const VERIFY_RUNTIME_DIAGNOSTIC_MAX_TOKENS =
  RUNTIME_FAILURE_DIAGNOSTIC_MAX_TOKENS;

export interface VerifyRuntimeIfApplicableOptions {
  /** Force the live verifier even when paths look like pure library edits. */
  force?: boolean;
  /** Extra glob-ish patterns treated as runtime entrypoints. */
  explicitPatterns?: readonly string[];
  /**
   * Live check spec. Required when applicable (or force=true) unless a hook
   * injects the full report. Workspace cwd defaults to the bridge root / arg.
   */
  check?: RuntimeCheckOrchestratorOptions;
  /** Soft token budget for failure diagnostics (default 200). */
  maxDiagnosticTokens?: number;
  /** Override totalTimeoutMs on the check when provided. */
  totalTimeoutMs?: number;
}

export interface VerifyRuntimeIfApplicableResult {
  applicable: boolean;
  skipped: boolean;
  reason: string;
  matchedPaths: string[];
  report: RuntimeVerificationReport | null;
  /** Concise ≤200-token failure diagnostic (empty when skipped/pass). */
  diagnostic: string;
  diagnosticTokens: number;
  latencyMs: number;
}

export interface ImpactedSymbolsContextOptions {
  maxTokens?: number;
  /** Cap caller/callee rows surfaced in the block. */
  maxRefs?: number;
}

export interface ImpactedSymbolsContextResult {
  query: string;
  context: string;
  tokenEstimate: number;
  definitions: CodeSymbol[];
  references: SymbolReference[];
  importers: string[];
  dependencies: string[];
  latencyMs: number;
}

export interface TurnOneRepoExperienceBridgeResult
  extends RecallRepoLessonsResult {
  storePath: string;
  latencyMs: number;
}

export interface RecordRunExperienceBridgeResult
  extends RecordVerifiedRunLessonResult {
  storePath: string;
  persisted: boolean;
  latencyMs: number;
}

export interface CapabilityBridgeMcpHooks {
  discoverProjectMcpConfig?: (
    options: McpHotplugDiscoverOptions,
  ) => McpDiscoveredConfig;
  createMcpHotplugRegistry?: () => McpHotplugRegistry;
}

export interface CapabilityBridgeAdrHooks {
  buildCompactPreferenceCard?: (
    preferences: readonly CodingPreference[],
    maxTokens?: number,
  ) => string;
  reconcileMemoryStaleness?: (input: {
    workspaceRoot: string;
    records: readonly AdrDecisionRecord[];
    changedFiles?: readonly string[];
    now?: string;
  }) => ReconcileMemoryStalenessResult;
}

export interface SelectImpactConeTestsOptions extends ImpactConeOptions {
  /**
   * When true (default), sync {@link IncrementalSymbolCache} before selecting
   * so live coding runs reuse the persistent git diff-tree index.
   */
  useIncrementalCache?: boolean;
}

export interface SelectImpactConeTestsBridgeResult extends ImpactConeResult {
  latencyMs: number;
  usedIncrementalCache: boolean;
  incrementalSync: IncrementalSyncStats | null;
}

export interface LookupDependencySignatureBridgeOptions {
  query: string;
  diagnosticMessage?: string;
  maxChars?: number;
  maxTokens?: number;
  goDocTimeoutMs?: number;
  workspaceRoot?: string;
  runGoDoc?: DependencySignatureLookupOptions["runGoDoc"];
}

export interface LookupDependencySignatureBridgeResult
  extends DependencySignatureLookupResult {
  latencyMs: number;
}

export interface SyncIncrementalSymbolCacheBridgeResult {
  latencyMs: number;
  sync: IncrementalSyncStats;
  cachePath: string;
}

export interface CapabilityBridgeOptions {
  workspaceRoot: string;
  /** Coding preferences / red-lines for the cache-friendly preference card. */
  preferences?: readonly CodingPreference[];
  /** ADR decision records used by `reconcileStaleAdrs`. */
  adrRecords?: readonly AdrDecisionRecord[];
  /** Preference card token budget (default 300). */
  preferenceCardMaxTokens?: number;
  /** Default RAG / code-intel token budget when callers omit one. */
  defaultCodeIntelTokenBudget?: number;
  /** MCP security policy forwarded to discovery. */
  mcpPolicy?: McpSecurityPolicy;
  /** Env used for MCP `${env:NAME}` interpolation (defaults to process.env). */
  mcpEnv?: NodeJS.ProcessEnv;
  /** Prefer `.mcp.json` over `.cursor/mcp.json` (default true). */
  mcpPreferProjectRoot?: boolean;
  /** LSP binary resolver override (tests / custom installs). */
  lspResolveBinary?: LspPoolOptions["resolveBinary"];
  /** LSP spawn override (tests). */
  lspSpawnServer?: LspPoolOptions["spawnServer"];
  /** Optional injectable subsystem factories / runners (tests). */
  hooks?: CapabilityBridgeCodeIntelHooks &
    CapabilityBridgeRuntimeHooks &
    CapabilityBridgeMcpHooks &
    CapabilityBridgeAdrHooks &
    CapabilityBridgeExperienceHooks;
  /** Clock override for ADR reconcile (tests). */
  now?: () => string;
  /** Override repo-lesson JSONL relative path (default under .projectos/). */
  experienceStoreRelPath?: string;
  /** Optional IncrementalSymbolCache path override (tests). */
  incrementalSymbolCachePath?: string;
  /** Optional IncrementalSymbolCache git runner override (tests). */
  incrementalSymbolCacheRunGit?: IncrementalSymbolCacheOptions["runGit"];
}

export interface CodeIntelLspEnrichment {
  path: string;
  line: number;
  col: number;
  definition: LspQueryResult<LspLocation[]>;
  references: LspQueryResult<LspLocation[]>;
}

export interface CodeIntelQueryResult {
  query: string;
  maxTokenBudget: number;
  hits: RagHit[];
  symbols: CodeSymbol[];
  references: SymbolReference[];
  graphStats: SymbolGraphIndexStats;
  ragStats: HybridRagIndexStats;
  /** True when any LSP call fell back to SymbolGraph / empty results. */
  lspFallbackUsed: boolean;
  /** Approximate tokens consumed by returned hit payloads. */
  tokenEstimate: number;
  latencyMs: number;
  lspEnrichments: CodeIntelLspEnrichment[];
}

export interface McpSyncResult {
  discovered: McpDiscoveredConfig;
  diff: McpConfigDiff;
  snapshot: McpHotplugRegistrySnapshot;
  /** Secret-redacted human/diagnostic summary (safe to log). */
  redactedSummary: string;
  latencyMs: number;
}

export interface BridgeTelemetryCounters {
  queryCodeIntel: number;
  verifyRuntime: number;
  verifyRuntimeIfApplicable: number;
  getImpactedSymbolsContext: number;
  getTurnOneRepoExperience: number;
  recordRunExperience: number;
  syncProjectMcpConfig: number;
  getCompactPreferenceCard: number;
  reconcileStaleAdrs: number;
  /** X11-B */
  selectImpactConeTests: number;
  lookupDependencySignature: number;
  syncIncrementalSymbolCache: number;
}

export interface BridgeTelemetryFallbacks {
  codeIntelLsp: number;
  runtimeTruncated: number;
  runtimeSkipped: number;
}

export interface BridgeTelemetryLatency {
  queryCodeIntelTotalMs: number;
  verifyRuntimeTotalMs: number;
  verifyRuntimeIfApplicableTotalMs: number;
  getImpactedSymbolsContextTotalMs: number;
  getTurnOneRepoExperienceTotalMs: number;
  recordRunExperienceTotalMs: number;
  syncProjectMcpConfigTotalMs: number;
  getCompactPreferenceCardTotalMs: number;
  reconcileStaleAdrsTotalMs: number;
  selectImpactConeTestsTotalMs: number;
  lookupDependencySignatureTotalMs: number;
  syncIncrementalSymbolCacheTotalMs: number;
  lastQueryCodeIntelMs: number | null;
  lastVerifyRuntimeMs: number | null;
  lastVerifyRuntimeIfApplicableMs: number | null;
  lastGetImpactedSymbolsContextMs: number | null;
  lastSyncProjectMcpConfigMs: number | null;
  lastSelectImpactConeTestsMs: number | null;
  lastLookupDependencySignatureMs: number | null;
  lastSyncIncrementalSymbolCacheMs: number | null;
}

export interface BridgeTelemetryTokenBudgets {
  lastCodeIntelBudget: number | null;
  lastCodeIntelTokenEstimate: number | null;
  lastPreferenceCardMaxTokens: number | null;
  lastPreferenceCardTokens: number | null;
  lastImpactedSymbolsMaxTokens: number | null;
  lastImpactedSymbolsTokens: number | null;
  lastTurnOneExperienceMaxTokens: number | null;
  lastTurnOneExperienceTokens: number | null;
  lastRuntimeDiagnosticTokens: number | null;
}

export interface BridgeTelemetry {
  disposed: boolean;
  initialized: {
    codeIntel: boolean;
    mcp: boolean;
    adr: boolean;
    experience: boolean;
    /** X11-B: IncrementalSymbolCache constructed. */
    incrementalSymbolCache: boolean;
  };
  invocations: BridgeTelemetryCounters;
  fallbacks: BridgeTelemetryFallbacks;
  latency: BridgeTelemetryLatency;
  tokenBudgets: BridgeTelemetryTokenBudgets;
}

export interface CapabilityBridge {
  queryCodeIntel(
    query: string,
    maxTokenBudget?: number,
  ): Promise<CodeIntelQueryResult>;
  verifyRuntime(
    spec: RuntimeCheckOrchestratorOptions,
  ): Promise<RuntimeVerificationReport>;
  /**
   * Lazy live RuntimeCheckOrchestrator — runs ONLY when changed paths look
   * like server/network/SSE/HTTP entrypoints (or opts.force). Zero overhead
   * on pure library tasks.
   */
  verifyRuntimeIfApplicable(
    changedPaths: readonly string[],
    workspaceDir?: string,
    opts?: VerifyRuntimeIfApplicableOptions,
  ): Promise<VerifyRuntimeIfApplicableResult>;
  /**
   * Compact callers/callees context for a failing file or symbol (≤150 tokens).
   */
  getImpactedSymbolsContext(
    failingFileOrSymbol: string,
    workspaceDir?: string,
    opts?: ImpactedSymbolsContextOptions,
  ): ImpactedSymbolsContextResult;
  /**
   * X11-B / X10-B #1 — Impact-cone minimal test selector for a fast pre-check
   * before a full test suite. Uses IncrementalSymbolCache when available.
   */
  selectImpactConeTests(
    changedFiles: readonly string[],
    opts?: SelectImpactConeTestsOptions,
  ): SelectImpactConeTestsBridgeResult;
  /**
   * X11-B / X10-B #2 — Bounded dependency signature hint for import/property
   * diagnostics (`.d.ts` / `.pyi` / `go doc`).
   */
  lookupDependencySignature(
    options: LookupDependencySignatureBridgeOptions,
  ): LookupDependencySignatureBridgeResult;
  /**
   * X11-B / X10-B #7 — Explicit IncrementalSymbolCache sync (git diff-tree).
   */
  syncIncrementalSymbolCache(): SyncIncrementalSymbolCacheBridgeResult;
  /**
   * Read-only repo-scoped Turn-1 user-context injection (≤120 tokens).
   * NEVER for system-prompt injection.
   */
  getTurnOneRepoExperience(
    workspaceDir: string | undefined,
    taskPrompt: string,
    opts?: { maxTokens?: number; changedFiles?: readonly string[] },
  ): TurnOneRepoExperienceBridgeResult;
  /** Persist distilled lessons from a verified-passing run (repo-private). */
  recordRunExperience(
    workspaceDir: string | undefined,
    runSummary: RunExperienceSummary,
  ): RecordRunExperienceBridgeResult;
  syncProjectMcpConfig(): McpSyncResult;
  getCompactPreferenceCard(maxTokens?: number): string;
  reconcileStaleAdrs(
    changedFiles?: readonly string[],
  ): ReconcileMemoryStalenessResult;
  /** Replace ADR records used by subsequent reconcile calls. */
  setAdrRecords(records: readonly AdrDecisionRecord[]): void;
  /** Replace preferences used by subsequent preference-card calls. */
  setPreferences(preferences: readonly CodingPreference[]): void;
  getBridgeTelemetry(): BridgeTelemetry;
  dispose(): Promise<void>;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

const DEFAULT_CODE_INTEL_TOKEN_BUDGET = 1200;
const LSP_ENRICH_LIMIT = 3;

function nowMs(): number {
  return Date.now();
}

function clampPositiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.floor(value);
}

function extractSymbolCandidate(query: string): string | undefined {
  const trimmed = query.trim();
  if (!trimmed) return undefined;
  // Bare identifier
  if (/^[A-Za-z_][A-Za-z0-9_]*$/u.test(trimmed)) return trimmed;
  // `path:Symbol` or trailing symbol token
  const pathSymbol = /(?:^|[/\s.:#])([A-Za-z_][A-Za-z0-9_]*)\s*$/u.exec(
    trimmed,
  );
  return pathSymbol?.[1];
}

function firstSymbolLocation(
  symbol: CodeSymbol,
): { path: string; line: number; col: number } | null {
  if (!symbol.path || !Number.isFinite(symbol.startLine)) return null;
  return {
    path: symbol.path,
    line: Math.max(1, symbol.startLine),
    col: 1,
  };
}

function normalizeWorkspaceDir(
  workspaceDir: string | undefined,
  fallback: string,
): string {
  const trimmed = workspaceDir?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

function looksLikeFilePath(value: string): boolean {
  return (
    value.includes("/") ||
    value.includes("\\") ||
    /\.[a-z0-9]+$/iu.test(value.trim())
  );
}

function estimateBridgeTokens(text: string): number {
  // Prefer the experience/runtime chars÷4 convention for diagnostic budgets.
  return estimateRepoLessonTokens(text);
}

function truncateBridgeTokens(text: string, maxTokens: number): string {
  const cap = clampPositiveInt(maxTokens, 1);
  if (estimateBridgeTokens(text) <= cap) return text;
  const maxChars = Math.max(1, cap * 4);
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function formatImpactedSymbolsContext(input: {
  query: string;
  definitions: readonly CodeSymbol[];
  references: readonly SymbolReference[];
  importers: readonly string[];
  dependencies: readonly string[];
  maxTokens: number;
  maxRefs: number;
}): string {
  const lines: string[] = [`## Impacted ${input.query}`];
  const defLines = input.definitions.slice(0, 4).map((symbol) => {
    const exported = symbol.exported ? " export" : "";
    return `def ${symbol.kind}${exported} ${symbol.name} @${symbol.path}:${symbol.startLine}`;
  });
  if (defLines.length > 0) lines.push(...defLines);

  const callerPaths = [
    ...new Set(
      input.references
        .filter((ref) => !ref.isDefinition)
        .map((ref) => `${ref.path}:${ref.line}`),
    ),
  ].slice(0, input.maxRefs);
  if (callerPaths.length > 0) {
    lines.push(`callers: ${callerPaths.join(", ")}`);
  }

  if (input.importers.length > 0) {
    lines.push(
      `importers: ${input.importers.slice(0, input.maxRefs).join(", ")}`,
    );
  }
  if (input.dependencies.length > 0) {
    lines.push(
      `callees/deps: ${input.dependencies.slice(0, input.maxRefs).join(", ")}`,
    );
  }

  if (lines.length === 1) {
    lines.push("(no symbol impact found)");
  }
  return truncateBridgeTokens(lines.join("\n"), input.maxTokens);
}

function buildRedactedMcpSummary(
  discovered: McpDiscoveredConfig,
  diff: McpConfigDiff,
): string {
  const serverLines = Object.values(discovered.servers)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((server) => JSON.stringify(safeServerSummary(server)));
  const issueLines = discovered.issues.map(
    (issue) =>
      `${issue.severity}:${issue.path}:${issue.serverName ?? "*"}:${issue.message}`,
  );
  const blockedLines = discovered.blocked.map(
    (item) => `blocked:${item.name}:${item.reason}`,
  );
  const diffLine = `diff:+${diff.added.length}/-${diff.removed.length}/~${diff.updated.length}/=${diff.unchanged.length}`;
  const raw = [
    `mcp-sync workspace=${discovered.workspaceRoot}`,
    diffLine,
    ...serverLines,
    ...issueLines,
    ...blockedLines,
  ].join("\n");
  return redactSecretsInText(raw);
}

class CapabilityBridgeImpl implements CapabilityBridge {
  private readonly workspaceRoot: string;
  private readonly defaultCodeIntelTokenBudget: number;
  private readonly preferenceCardMaxTokens: number;
  private readonly mcpPolicy: McpSecurityPolicy | undefined;
  private readonly mcpEnv: NodeJS.ProcessEnv | undefined;
  private readonly mcpPreferProjectRoot: boolean | undefined;
  private readonly lspResolveBinary: LspPoolOptions["resolveBinary"] | undefined;
  private readonly lspSpawnServer: LspPoolOptions["spawnServer"] | undefined;
  private readonly hooks: NonNullable<CapabilityBridgeOptions["hooks"]>;
  private readonly nowFn: () => string;
  private readonly experienceStoreRelPath: string;
  private readonly incrementalSymbolCachePath: string | undefined;
  private readonly incrementalSymbolCacheRunGit:
    | IncrementalSymbolCacheOptions["runGit"]
    | undefined;
  private experienceTouched = false;

  private preferences: CodingPreference[];
  private adrRecords: AdrDecisionRecord[];

  private disposed = false;
  private graph: SymbolGraph | null = null;
  private rag: HybridRagIndex | null = null;
  private lsp: LspPool | null = null;
  private incrementalCache: IncrementalSymbolCache | null = null;
  private codeIntelReady = false;
  private lastGraphStats: SymbolGraphIndexStats = {
    scanned: 0,
    indexed: 0,
    skippedUnchanged: 0,
    pruned: 0,
    errors: 0,
  };
  private mcpRegistry: McpHotplugRegistry | null = null;

  private readonly invocations: BridgeTelemetryCounters = {
    queryCodeIntel: 0,
    verifyRuntime: 0,
    verifyRuntimeIfApplicable: 0,
    getImpactedSymbolsContext: 0,
    getTurnOneRepoExperience: 0,
    recordRunExperience: 0,
    syncProjectMcpConfig: 0,
    getCompactPreferenceCard: 0,
    reconcileStaleAdrs: 0,
    selectImpactConeTests: 0,
    lookupDependencySignature: 0,
    syncIncrementalSymbolCache: 0,
  };
  private readonly fallbacks: BridgeTelemetryFallbacks = {
    codeIntelLsp: 0,
    runtimeTruncated: 0,
    runtimeSkipped: 0,
  };
  private readonly latency: BridgeTelemetryLatency = {
    queryCodeIntelTotalMs: 0,
    verifyRuntimeTotalMs: 0,
    verifyRuntimeIfApplicableTotalMs: 0,
    getImpactedSymbolsContextTotalMs: 0,
    getTurnOneRepoExperienceTotalMs: 0,
    recordRunExperienceTotalMs: 0,
    syncProjectMcpConfigTotalMs: 0,
    getCompactPreferenceCardTotalMs: 0,
    reconcileStaleAdrsTotalMs: 0,
    selectImpactConeTestsTotalMs: 0,
    lookupDependencySignatureTotalMs: 0,
    syncIncrementalSymbolCacheTotalMs: 0,
    lastQueryCodeIntelMs: null,
    lastVerifyRuntimeMs: null,
    lastVerifyRuntimeIfApplicableMs: null,
    lastGetImpactedSymbolsContextMs: null,
    lastSyncProjectMcpConfigMs: null,
    lastSelectImpactConeTestsMs: null,
    lastLookupDependencySignatureMs: null,
    lastSyncIncrementalSymbolCacheMs: null,
  };
  private readonly tokenBudgets: BridgeTelemetryTokenBudgets = {
    lastCodeIntelBudget: null,
    lastCodeIntelTokenEstimate: null,
    lastPreferenceCardMaxTokens: null,
    lastPreferenceCardTokens: null,
    lastImpactedSymbolsMaxTokens: null,
    lastImpactedSymbolsTokens: null,
    lastTurnOneExperienceMaxTokens: null,
    lastTurnOneExperienceTokens: null,
    lastRuntimeDiagnosticTokens: null,
  };

  constructor(options: CapabilityBridgeOptions) {
    this.workspaceRoot = options.workspaceRoot;
    this.defaultCodeIntelTokenBudget = clampPositiveInt(
      options.defaultCodeIntelTokenBudget,
      DEFAULT_CODE_INTEL_TOKEN_BUDGET,
    );
    this.preferenceCardMaxTokens = clampPositiveInt(
      options.preferenceCardMaxTokens,
      DEFAULT_PREFERENCE_CARD_MAX_TOKENS,
    );
    this.mcpPolicy = options.mcpPolicy;
    this.mcpEnv = options.mcpEnv;
    this.mcpPreferProjectRoot = options.mcpPreferProjectRoot;
    this.lspResolveBinary = options.lspResolveBinary;
    this.lspSpawnServer = options.lspSpawnServer;
    this.hooks = options.hooks ?? {};
    this.nowFn = options.now ?? (() => new Date().toISOString());
    this.preferences = options.preferences ? [...options.preferences] : [];
    this.adrRecords = options.adrRecords ? [...options.adrRecords] : [];
    this.experienceStoreRelPath =
      options.experienceStoreRelPath?.trim() ||
      DEFAULT_REPO_LESSON_STORE_RELPATH;
    this.incrementalSymbolCachePath = options.incrementalSymbolCachePath;
    this.incrementalSymbolCacheRunGit = options.incrementalSymbolCacheRunGit;
  }

  private assertActive(): void {
    if (this.disposed) {
      throw new Error("CapabilityBridge has been disposed");
    }
  }

  private ensureCodeIntel(): {
    graph: SymbolGraph;
    rag: HybridRagIndex;
    lsp: LspPool;
  } {
    this.assertActive();
    if (!this.graph) {
      this.graph =
        this.hooks.createSymbolGraph?.(this.workspaceRoot) ??
        new SymbolGraph({ root: this.workspaceRoot });
    }
    if (!this.rag) {
      this.rag =
        this.hooks.createHybridRagIndex?.(this.workspaceRoot, this.graph) ??
        new HybridRagIndex({
          root: this.workspaceRoot,
          symbolGraph: this.graph,
        });
    }
    if (!this.lsp) {
      if (this.hooks.createLspPool) {
        this.lsp = this.hooks.createLspPool(this.workspaceRoot, this.graph);
      } else {
        const lspOptions: LspPoolOptions = {
          workspaceRoot: this.workspaceRoot,
          symbolGraph: this.graph,
        };
        if (this.lspResolveBinary !== undefined) {
          lspOptions.resolveBinary = this.lspResolveBinary;
        }
        if (this.lspSpawnServer !== undefined) {
          lspOptions.spawnServer = this.lspSpawnServer;
        }
        this.lsp = new LspPool(lspOptions);
      }
    }
    if (!this.codeIntelReady) {
      this.lastGraphStats = this.graph.index();
      this.rag.index();
      this.codeIntelReady = true;
    }
    return { graph: this.graph, rag: this.rag, lsp: this.lsp };
  }

  private ensureIncrementalSymbolCache(): IncrementalSymbolCache {
    this.assertActive();
    if (!this.graph) {
      this.graph =
        this.hooks.createSymbolGraph?.(this.workspaceRoot) ??
        new SymbolGraph({ root: this.workspaceRoot });
    }
    if (!this.incrementalCache) {
      if (this.hooks.createIncrementalSymbolCache) {
        this.incrementalCache = this.hooks.createIncrementalSymbolCache(
          this.workspaceRoot,
          this.graph,
        );
      } else {
        const cacheOptions: IncrementalSymbolCacheOptions = {
          root: this.workspaceRoot,
          symbolGraph: this.graph,
        };
        if (this.incrementalSymbolCachePath !== undefined) {
          cacheOptions.cachePath = this.incrementalSymbolCachePath;
        }
        if (this.incrementalSymbolCacheRunGit !== undefined) {
          cacheOptions.runGit = this.incrementalSymbolCacheRunGit;
        }
        this.incrementalCache = new IncrementalSymbolCache(cacheOptions);
      }
    }
    return this.incrementalCache;
  }

  private ensureMcpRegistry(): McpHotplugRegistry {
    this.assertActive();
    if (!this.mcpRegistry) {
      this.mcpRegistry =
        this.hooks.createMcpHotplugRegistry?.() ?? createMcpHotplugRegistry();
    }
    return this.mcpRegistry;
  }

  async queryCodeIntel(
    query: string,
    maxTokenBudget?: number,
  ): Promise<CodeIntelQueryResult> {
    this.assertActive();
    const started = nowMs();
    this.invocations.queryCodeIntel += 1;

    const budget = clampPositiveInt(
      maxTokenBudget,
      this.defaultCodeIntelTokenBudget,
    );
    const { graph, rag, lsp } = this.ensureCodeIntel();

    const hits = rag.query(query, { maxTokenBudget: budget, limit: 8 });
    const symbolName = extractSymbolCandidate(query);
    const symbols = symbolName
      ? graph.findSymbolDefinitions(symbolName)
      : [];
    const references = symbolName
      ? graph.findSymbolReferences(symbolName)
      : [];

    const enrichments: CodeIntelLspEnrichment[] = [];
    let lspFallbackUsed = false;

    const symbolTargets = symbols
      .map(firstSymbolLocation)
      .filter((loc): loc is NonNullable<typeof loc> => loc !== null)
      .slice(0, LSP_ENRICH_LIMIT);

    // Also enrich from top RAG symbol hits when graph lookup had no name hit.
    if (symbolTargets.length === 0) {
      for (const hit of hits) {
        if (enrichments.length >= LSP_ENRICH_LIMIT) break;
        if (!hit.chunk.symbolName || !hit.chunk.path) continue;
        const defs = graph.findSymbolDefinitions(hit.chunk.symbolName);
        const loc = defs.map(firstSymbolLocation).find(Boolean);
        if (loc) symbolTargets.push(loc);
      }
    }

    for (const target of symbolTargets.slice(0, LSP_ENRICH_LIMIT)) {
      const definition = await lsp.getDefinition(
        target.path,
        target.line,
        target.col,
      );
      const refs = await lsp.getReferences(
        target.path,
        target.line,
        target.col,
      );
      if (definition.fallbackUsed || refs.fallbackUsed) {
        lspFallbackUsed = true;
        this.fallbacks.codeIntelLsp += 1;
      }
      enrichments.push({
        path: target.path,
        line: target.line,
        col: target.col,
        definition,
        references: refs,
      });
    }

    // Missing binaries with no enrichable symbols still count as a soft
    // fallback signal when the pool reports every language missing.
    if (!lspFallbackUsed && enrichments.length === 0) {
      const status = lsp.getPoolStatus();
      if (
        status.servers.length > 0 &&
        status.servers.every((server) => server.state === "missing")
      ) {
        lspFallbackUsed = true;
        this.fallbacks.codeIntelLsp += 1;
      }
    }

    const tokenEstimate = hits.reduce(
      (sum, hit) => sum + (hit.chunk.tokenCount || estimateTokens(hit.chunk.text)),
      0,
    );
    const latencyMs = Math.max(0, nowMs() - started);
    this.latency.queryCodeIntelTotalMs += latencyMs;
    this.latency.lastQueryCodeIntelMs = latencyMs;
    this.tokenBudgets.lastCodeIntelBudget = budget;
    this.tokenBudgets.lastCodeIntelTokenEstimate = tokenEstimate;

    return {
      query,
      maxTokenBudget: budget,
      hits,
      symbols,
      references,
      graphStats: { ...this.lastGraphStats },
      ragStats: rag.stats(),
      lspFallbackUsed,
      tokenEstimate,
      latencyMs,
      lspEnrichments: enrichments,
    };
  }

  async verifyRuntime(
    spec: RuntimeCheckOrchestratorOptions,
  ): Promise<RuntimeVerificationReport> {
    this.assertActive();
    const started = nowMs();
    this.invocations.verifyRuntime += 1;

    const runner =
      this.hooks.runRuntimeSelfCheck ?? runRuntimeSelfCheck;
    const report = await runner(spec);

    const summary = report.summary ?? "";
    const summaryJson = report.summaryJson ?? "";
    if (
      summary.length > CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS ||
      summaryJson.length > CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS
    ) {
      this.fallbacks.runtimeTruncated += 1;
    }

    // Defensive clamp — orchestrator already caps, but the bridge guarantees
    // a compact ≤2500-char diagnostic surface for tool-loop repair.
    if (summary.length > CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS) {
      report.summary = summary.slice(0, CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS);
    }
    if (summaryJson.length > CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS) {
      report.summaryJson = summaryJson.slice(
        0,
        CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS,
      );
    }

    const latencyMs = Math.max(0, nowMs() - started);
    this.latency.verifyRuntimeTotalMs += latencyMs;
    this.latency.lastVerifyRuntimeMs = latencyMs;
    return report;
  }

  async verifyRuntimeIfApplicable(
    changedPaths: readonly string[],
    workspaceDir?: string,
    opts?: VerifyRuntimeIfApplicableOptions,
  ): Promise<VerifyRuntimeIfApplicableResult> {
    this.assertActive();
    const started = nowMs();
    this.invocations.verifyRuntimeIfApplicable += 1;

    const decision = shouldVerifyRuntimeForChanges(changedPaths, {
      ...(opts?.force !== undefined ? { force: opts.force } : {}),
      ...(opts?.explicitPatterns !== undefined
        ? { explicitPatterns: opts.explicitPatterns }
        : {}),
    });

    if (!decision.applicable) {
      this.fallbacks.runtimeSkipped += 1;
      const latencyMs = Math.max(0, nowMs() - started);
      this.latency.verifyRuntimeIfApplicableTotalMs += latencyMs;
      this.latency.lastVerifyRuntimeIfApplicableMs = latencyMs;
      this.tokenBudgets.lastRuntimeDiagnosticTokens = 0;
      return {
        applicable: false,
        skipped: true,
        reason: decision.reason,
        matchedPaths: decision.matchedPaths,
        report: null,
        diagnostic: "",
        diagnosticTokens: 0,
        latencyMs,
      };
    }

    const cwd = normalizeWorkspaceDir(workspaceDir, this.workspaceRoot);
    const maxDiagnosticTokens = clampPositiveInt(
      opts?.maxDiagnosticTokens,
      VERIFY_RUNTIME_DIAGNOSTIC_MAX_TOKENS,
    );

    if (!opts?.check && !this.hooks.runRuntimeSelfCheck) {
      throw new Error(
        "verifyRuntimeIfApplicable requires opts.check (or a runRuntimeSelfCheck hook)",
      );
    }

    const check: RuntimeCheckOrchestratorOptions = {
      ...(opts?.check ?? {
        id: "runtime-if-applicable",
        endpoints: [],
        fallbackMode: "http",
      }),
    };
    if (opts?.totalTimeoutMs !== undefined) {
      check.totalTimeoutMs = opts.totalTimeoutMs;
    } else if (check.totalTimeoutMs === undefined) {
      check.totalTimeoutMs = 20_000;
    }
    if (check.start && check.start.cwd === undefined) {
      check.start = { ...check.start, cwd };
    }
    if (check.build && check.build.cwd === undefined) {
      check.build = { ...check.build, cwd };
    }
    if (!check.id) {
      check.id = "runtime-if-applicable";
    }
    if (!check.fallbackMode) {
      check.fallbackMode = "http";
    }

    const runner =
      this.hooks.runRuntimeSelfCheck ??
      ((spec: RuntimeCheckOrchestratorOptions) =>
        new RuntimeCheckOrchestrator(spec).run());
    const report = await runner(check);

    // Reuse the bridge clamp for the long summary, then build the ≤200-token
    // structured failure diagnostic used by mid-run repair pivots.
    if (
      (report.summary?.length ?? 0) > CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS ||
      (report.summaryJson?.length ?? 0) > CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS
    ) {
      this.fallbacks.runtimeTruncated += 1;
      if (report.summary.length > CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS) {
        report.summary = report.summary.slice(
          0,
          CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS,
        );
      }
      if (report.summaryJson.length > CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS) {
        report.summaryJson = report.summaryJson.slice(
          0,
          CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS,
        );
      }
    }

    const diagnostic = report.passed
      ? ""
      : formatRuntimeFailureDiagnostic(report, maxDiagnosticTokens);
    const diagnosticTokens = report.passed
      ? 0
      : estimateRuntimeDiagnosticTokens(diagnostic);

    const latencyMs = Math.max(0, nowMs() - started);
    this.latency.verifyRuntimeIfApplicableTotalMs += latencyMs;
    this.latency.lastVerifyRuntimeIfApplicableMs = latencyMs;
    this.latency.verifyRuntimeTotalMs += latencyMs;
    this.latency.lastVerifyRuntimeMs = latencyMs;
    this.invocations.verifyRuntime += 1;
    this.tokenBudgets.lastRuntimeDiagnosticTokens = diagnosticTokens;

    return {
      applicable: true,
      skipped: false,
      reason: decision.reason,
      matchedPaths: decision.matchedPaths,
      report,
      diagnostic,
      diagnosticTokens,
      latencyMs,
    };
  }

  getImpactedSymbolsContext(
    failingFileOrSymbol: string,
    workspaceDir?: string,
    opts?: ImpactedSymbolsContextOptions,
  ): ImpactedSymbolsContextResult {
    this.assertActive();
    const started = nowMs();
    this.invocations.getImpactedSymbolsContext += 1;

    const query = failingFileOrSymbol.trim();
    const maxTokens = clampPositiveInt(
      opts?.maxTokens,
      IMPACTED_SYMBOLS_CONTEXT_MAX_TOKENS,
    );
    const maxRefs = clampPositiveInt(opts?.maxRefs, 6);
    const cwd = normalizeWorkspaceDir(workspaceDir, this.workspaceRoot);

    let graph: SymbolGraph;
    if (cwd === this.workspaceRoot) {
      graph = this.ensureCodeIntel().graph;
    } else {
      graph =
        this.hooks.createSymbolGraph?.(cwd) ?? new SymbolGraph({ root: cwd });
      graph.index();
    }

    let definitions: CodeSymbol[] = [];
    let references: SymbolReference[] = [];
    let importers: string[] = [];
    let dependencies: string[] = [];

    if (looksLikeFilePath(query)) {
      const rel = query.replace(/\\/g, "/").replace(/^\.\//u, "");
      importers = graph.getImporters(rel);
      dependencies = graph.getDependencies(rel);
      const record = graph.getFile(rel);
      definitions = record?.symbols.slice(0, maxRefs) ?? [];
      // Pull references for the first few symbols defined in the file.
      const refNames = definitions.slice(0, 3).map((symbol) => symbol.name);
      const seen = new Set<string>();
      for (const name of refNames) {
        for (const ref of graph.findSymbolReferences(name)) {
          const key = `${ref.path}:${ref.line}:${ref.name}:${ref.isDefinition}`;
          if (seen.has(key)) continue;
          seen.add(key);
          references.push(ref);
        }
      }
    } else {
      const symbolName = extractSymbolCandidate(query) ?? query;
      definitions = graph.findSymbolDefinitions(symbolName);
      references = graph.findSymbolReferences(symbolName);
      const primaryPath = definitions[0]?.path;
      if (primaryPath) {
        importers = graph.getImporters(primaryPath);
        dependencies = graph.getDependencies(primaryPath);
      }
    }

    const context = formatImpactedSymbolsContext({
      query,
      definitions,
      references,
      importers,
      dependencies,
      maxTokens,
      maxRefs,
    });
    const tokenEstimate = estimateBridgeTokens(context);
    const latencyMs = Math.max(0, nowMs() - started);
    this.latency.getImpactedSymbolsContextTotalMs += latencyMs;
    this.latency.lastGetImpactedSymbolsContextMs = latencyMs;
    this.tokenBudgets.lastImpactedSymbolsMaxTokens = maxTokens;
    this.tokenBudgets.lastImpactedSymbolsTokens = tokenEstimate;

    return {
      query,
      context,
      tokenEstimate,
      definitions,
      references,
      importers,
      dependencies,
      latencyMs,
    };
  }

  selectImpactConeTests(
    changedFiles: readonly string[],
    opts?: SelectImpactConeTestsOptions,
  ): SelectImpactConeTestsBridgeResult {
    this.assertActive();
    const started = nowMs();
    this.invocations.selectImpactConeTests += 1;

    const useIncrementalCache = opts?.useIncrementalCache !== false;
    let incrementalSync: IncrementalSyncStats | null = null;
    let graph: SymbolGraph;

    if (useIncrementalCache) {
      const cache = this.ensureIncrementalSymbolCache();
      incrementalSync = cache.sync();
      graph = cache.getSymbolGraph();
      this.lastGraphStats = incrementalSync.indexStats;
      this.codeIntelReady = true;
    } else {
      graph = this.ensureCodeIntel().graph;
    }

    const selector = this.hooks.selectImpactConeTests ?? selectImpactedTests;
    const coneOptions: ImpactConeOptions = {};
    if (opts?.maxDepth !== undefined) coneOptions.maxDepth = opts.maxDepth;
    if (opts?.maxTests !== undefined) coneOptions.maxTests = opts.maxTests;
    if (opts?.reverseAdjacency !== undefined) {
      coneOptions.reverseAdjacency = opts.reverseAdjacency;
    }
    if (opts?.includeChangedTests !== undefined) {
      coneOptions.includeChangedTests = opts.includeChangedTests;
    }

    const result = selector(changedFiles, graph, coneOptions);
    const latencyMs = Math.max(0, nowMs() - started);
    this.latency.selectImpactConeTestsTotalMs += latencyMs;
    this.latency.lastSelectImpactConeTestsMs = latencyMs;

    return {
      ...result,
      latencyMs,
      usedIncrementalCache: useIncrementalCache,
      incrementalSync,
    };
  }

  lookupDependencySignature(
    options: LookupDependencySignatureBridgeOptions,
  ): LookupDependencySignatureBridgeResult {
    this.assertActive();
    const started = nowMs();
    this.invocations.lookupDependencySignature += 1;

    const query = options.query?.trim() ?? "";
    const workspaceRoot = normalizeWorkspaceDir(
      options.workspaceRoot,
      this.workspaceRoot,
    );
    const lookup =
      this.hooks.lookupDependencySignature ?? lookupDependencySignatureImpl;
    const lookupOptions: DependencySignatureLookupOptions = {
      workspaceRoot,
      query,
    };
    if (options.diagnosticMessage !== undefined) {
      lookupOptions.diagnosticMessage = options.diagnosticMessage;
    }
    if (options.maxChars !== undefined) {
      lookupOptions.maxChars = options.maxChars;
    }
    if (options.maxTokens !== undefined) {
      lookupOptions.maxTokens = options.maxTokens;
    }
    if (options.goDocTimeoutMs !== undefined) {
      lookupOptions.goDocTimeoutMs = options.goDocTimeoutMs;
    }
    if (options.runGoDoc !== undefined) {
      lookupOptions.runGoDoc = options.runGoDoc;
    }

    const result = lookup(lookupOptions);
    const latencyMs = Math.max(0, nowMs() - started);
    this.latency.lookupDependencySignatureTotalMs += latencyMs;
    this.latency.lastLookupDependencySignatureMs = latencyMs;
    return { ...result, latencyMs };
  }

  syncIncrementalSymbolCache(): SyncIncrementalSymbolCacheBridgeResult {
    this.assertActive();
    const started = nowMs();
    this.invocations.syncIncrementalSymbolCache += 1;

    const cache = this.ensureIncrementalSymbolCache();
    const sync = cache.sync();
    this.lastGraphStats = sync.indexStats;
    this.codeIntelReady = true;

    const latencyMs = Math.max(0, nowMs() - started);
    this.latency.syncIncrementalSymbolCacheTotalMs += latencyMs;
    this.latency.lastSyncIncrementalSymbolCacheMs = latencyMs;
    return {
      latencyMs,
      sync,
      cachePath: cache.getCachePath(),
    };
  }

  getTurnOneRepoExperience(
    workspaceDir: string | undefined,
    taskPrompt: string,
    opts?: { maxTokens?: number; changedFiles?: readonly string[] },
  ): TurnOneRepoExperienceBridgeResult {
    this.assertActive();
    const started = nowMs();
    this.invocations.getTurnOneRepoExperience += 1;
    this.experienceTouched = true;

    const cwd = normalizeWorkspaceDir(workspaceDir, this.workspaceRoot);
    const maxTokens = clampPositiveInt(
      opts?.maxTokens,
      TURN_ONE_REPO_EXPERIENCE_MAX_TOKENS,
    );
    const runner =
      this.hooks.getTurnOneRepoExperience ?? recallTurnOneRepoExperience;
    const recalled = runner({
      workspaceRoot: cwd,
      taskPrompt,
      maxTokens,
      storeRelPath: this.experienceStoreRelPath,
      now: this.nowFn(),
      ...(opts?.changedFiles !== undefined
        ? { changedFiles: opts.changedFiles }
        : {}),
    });

    const latencyMs = Math.max(0, nowMs() - started);
    this.latency.getTurnOneRepoExperienceTotalMs += latencyMs;
    this.tokenBudgets.lastTurnOneExperienceMaxTokens = maxTokens;
    this.tokenBudgets.lastTurnOneExperienceTokens = recalled.tokenEstimate;
    return { ...recalled, latencyMs };
  }

  recordRunExperience(
    workspaceDir: string | undefined,
    runSummary: RunExperienceSummary,
  ): RecordRunExperienceBridgeResult {
    this.assertActive();
    const started = nowMs();
    this.invocations.recordRunExperience += 1;
    this.experienceTouched = true;

    const cwd = normalizeWorkspaceDir(workspaceDir, this.workspaceRoot);
    const runner = this.hooks.recordRunExperience ?? persistRunExperience;
    const result = runner(cwd, runSummary, {
      storeRelPath: this.experienceStoreRelPath,
      persist: true,
    });

    const latencyMs = Math.max(0, nowMs() - started);
    this.latency.recordRunExperienceTotalMs += latencyMs;
    return { ...result, latencyMs };
  }

  syncProjectMcpConfig(): McpSyncResult {
    this.assertActive();
    const started = nowMs();
    this.invocations.syncProjectMcpConfig += 1;

    const discover =
      this.hooks.discoverProjectMcpConfig ?? discoverProjectMcpConfig;
    const discoverOptions: McpHotplugDiscoverOptions = {
      workspaceRoot: this.workspaceRoot,
    };
    if (this.mcpEnv !== undefined) discoverOptions.env = this.mcpEnv;
    if (this.mcpPolicy !== undefined) discoverOptions.policy = this.mcpPolicy;
    if (this.mcpPreferProjectRoot !== undefined) {
      discoverOptions.preferProjectRoot = this.mcpPreferProjectRoot;
    }

    const discovered = discover(discoverOptions);
    const registry = this.ensureMcpRegistry();
    const diff = registry.applyDiscovered(discovered);
    const snapshot = registry.getSnapshot();
    const redactedSummary = buildRedactedMcpSummary(discovered, diff);

    const latencyMs = Math.max(0, nowMs() - started);
    this.latency.syncProjectMcpConfigTotalMs += latencyMs;
    this.latency.lastSyncProjectMcpConfigMs = latencyMs;

    return {
      discovered,
      diff,
      snapshot,
      redactedSummary,
      latencyMs,
    };
  }

  getCompactPreferenceCard(maxTokens?: number): string {
    this.assertActive();
    const started = nowMs();
    this.invocations.getCompactPreferenceCard += 1;

    const cap = clampPositiveInt(maxTokens, this.preferenceCardMaxTokens);
    const builder =
      this.hooks.buildCompactPreferenceCard ?? buildCompactPreferenceCard;
    const card = builder(this.preferences, cap);
    const tokens = estimatePreferenceTokens(card);

    const latencyMs = Math.max(0, nowMs() - started);
    this.latency.getCompactPreferenceCardTotalMs += latencyMs;
    this.tokenBudgets.lastPreferenceCardMaxTokens = cap;
    this.tokenBudgets.lastPreferenceCardTokens = tokens;
    return card;
  }

  reconcileStaleAdrs(
    changedFiles?: readonly string[],
  ): ReconcileMemoryStalenessResult {
    this.assertActive();
    const started = nowMs();
    this.invocations.reconcileStaleAdrs += 1;

    const reconcile =
      this.hooks.reconcileMemoryStaleness ?? reconcileMemoryStaleness;
    const input: {
      workspaceRoot: string;
      records: readonly AdrDecisionRecord[];
      changedFiles?: readonly string[];
      now?: string;
    } = {
      workspaceRoot: this.workspaceRoot,
      records: this.adrRecords,
      now: this.nowFn(),
    };
    if (changedFiles !== undefined) {
      input.changedFiles = changedFiles;
    }

    const result = reconcile(input);
    this.adrRecords = result.records.map((record) => ({ ...record }));

    const latencyMs = Math.max(0, nowMs() - started);
    this.latency.reconcileStaleAdrsTotalMs += latencyMs;
    return result;
  }

  setAdrRecords(records: readonly AdrDecisionRecord[]): void {
    this.assertActive();
    this.adrRecords = records.map((record) => ({ ...record }));
  }

  setPreferences(preferences: readonly CodingPreference[]): void {
    this.assertActive();
    this.preferences = preferences.map((pref) => ({ ...pref }));
  }

  getBridgeTelemetry(): BridgeTelemetry {
    return {
      disposed: this.disposed,
      initialized: {
        codeIntel: this.codeIntelReady,
        mcp: this.mcpRegistry !== null,
        adr:
          this.invocations.getCompactPreferenceCard > 0 ||
          this.invocations.reconcileStaleAdrs > 0,
        experience: this.experienceTouched,
        incrementalSymbolCache: this.incrementalCache !== null,
      },
      invocations: { ...this.invocations },
      fallbacks: { ...this.fallbacks },
      latency: { ...this.latency },
      tokenBudgets: { ...this.tokenBudgets },
    };
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;

    const lsp = this.lsp;
    this.lsp = null;
    this.graph = null;
    this.rag = null;
    this.incrementalCache = null;
    this.codeIntelReady = false;

    if (this.mcpRegistry) {
      const snapshot = this.mcpRegistry.getSnapshot();
      for (const name of Object.keys(snapshot.servers)) {
        this.mcpRegistry.deactivate(name);
      }
      this.mcpRegistry = null;
    }

    if (lsp) {
      await lsp.disposeAll();
    }
  }
}

/**
 * Create a zero-overhead lazy unified harness capability bridge.
 *
 * Construction allocates only lightweight telemetry counters — SymbolGraph,
 * HybridRagIndex, LspPool, IncrementalSymbolCache, and the MCP hot-plug
 * registry initialize on first method call that needs them.
 */
export function createCapabilityBridge(
  options: CapabilityBridgeOptions,
): CapabilityBridge {
  if (!options.workspaceRoot || !options.workspaceRoot.trim()) {
    throw new Error("createCapabilityBridge requires a non-empty workspaceRoot");
  }
  return new CapabilityBridgeImpl(options);
}

/** @deprecated Prefer {@link createCapabilityBridge}. */
export const createUnifiedHarnessCapabilityBridge = createCapabilityBridge;
/** Alias matching Milestone X11-B naming. */
export type UnifiedHarnessCapabilityBridge = CapabilityBridge;
