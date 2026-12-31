/**
 * Milestone X3-C — Unified Harness Capability Bridge.
 *
 * Zero-overhead lazy facade that bridges:
 *   - services/code-intel (SymbolGraph + HybridRagIndex + LspPool)
 *   - services/runtime-verifier (PTY + Playwright/HTTP smoke checks)
 *   - services/harness/mcp-hotplug (project `.mcp.json` hot-reload)
 *   - services/next-gen-bot/adr-memory-sync (preference card + ADR staleness)
 *
 * Subsystems construct only on first use. `dispose()` tears down the LSP pool
 * and drops MCP registry / process handles. Never logs secret values.
 */

import {
  HybridRagIndex,
  LspPool,
  SymbolGraph,
  estimateTokens,
  type CodeSymbol,
  type HybridRagIndexStats,
  type LspLocation,
  type LspPoolOptions,
  type LspQueryResult,
  type RagHit,
  type SymbolGraphIndexStats,
  type SymbolReference,
} from "../code-intel/index.js";
import {
  RUNTIME_REPORT_SUMMARY_MAX_CHARS,
  runRuntimeSelfCheck,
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
}

export interface CapabilityBridgeRuntimeHooks {
  runRuntimeSelfCheck?: (
    spec: RuntimeCheckOrchestratorOptions,
  ) => Promise<RuntimeVerificationReport>;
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
    CapabilityBridgeAdrHooks;
  /** Clock override for ADR reconcile (tests). */
  now?: () => string;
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
  syncProjectMcpConfig: number;
  getCompactPreferenceCard: number;
  reconcileStaleAdrs: number;
}

export interface BridgeTelemetryFallbacks {
  codeIntelLsp: number;
  runtimeTruncated: number;
}

export interface BridgeTelemetryLatency {
  queryCodeIntelTotalMs: number;
  verifyRuntimeTotalMs: number;
  syncProjectMcpConfigTotalMs: number;
  getCompactPreferenceCardTotalMs: number;
  reconcileStaleAdrsTotalMs: number;
  lastQueryCodeIntelMs: number | null;
  lastVerifyRuntimeMs: number | null;
  lastSyncProjectMcpConfigMs: number | null;
}

export interface BridgeTelemetryTokenBudgets {
  lastCodeIntelBudget: number | null;
  lastCodeIntelTokenEstimate: number | null;
  lastPreferenceCardMaxTokens: number | null;
  lastPreferenceCardTokens: number | null;
}

export interface BridgeTelemetry {
  disposed: boolean;
  initialized: {
    codeIntel: boolean;
    mcp: boolean;
    adr: boolean;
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

  private preferences: CodingPreference[];
  private adrRecords: AdrDecisionRecord[];

  private disposed = false;
  private graph: SymbolGraph | null = null;
  private rag: HybridRagIndex | null = null;
  private lsp: LspPool | null = null;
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
    syncProjectMcpConfig: 0,
    getCompactPreferenceCard: 0,
    reconcileStaleAdrs: 0,
  };
  private readonly fallbacks: BridgeTelemetryFallbacks = {
    codeIntelLsp: 0,
    runtimeTruncated: 0,
  };
  private readonly latency: BridgeTelemetryLatency = {
    queryCodeIntelTotalMs: 0,
    verifyRuntimeTotalMs: 0,
    syncProjectMcpConfigTotalMs: 0,
    getCompactPreferenceCardTotalMs: 0,
    reconcileStaleAdrsTotalMs: 0,
    lastQueryCodeIntelMs: null,
    lastVerifyRuntimeMs: null,
    lastSyncProjectMcpConfigMs: null,
  };
  private readonly tokenBudgets: BridgeTelemetryTokenBudgets = {
    lastCodeIntelBudget: null,
    lastCodeIntelTokenEstimate: null,
    lastPreferenceCardMaxTokens: null,
    lastPreferenceCardTokens: null,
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
 * HybridRagIndex, LspPool, and the MCP hot-plug registry initialize on first
 * method call that needs them.
 */
export function createCapabilityBridge(
  options: CapabilityBridgeOptions,
): CapabilityBridge {
  if (!options.workspaceRoot || !options.workspaceRoot.trim()) {
    throw new Error("createCapabilityBridge requires a non-empty workspaceRoot");
  }
  return new CapabilityBridgeImpl(options);
}
