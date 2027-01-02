/**
 * X6-A / X7-A — Lazy live wiring for `createCapabilityBridge` (X5-C).
 *
 * Zero overhead on construct: the bridge allocates only when a hook is first
 * needed. Every call is wrapped in try/catch so bridge failures never crash
 * the tool loop. System-prompt prefix is never mutated by these helpers.
 *
 * X7-A: when server/HTTP/SSE/proxy entrypoints change, pre-finish runtime
 * verify ALWAYS runs — a default bounded check is synthesized when the caller
 * did not supply `runtimeVerifyCheck` / `runRuntimeSelfCheck`, and applicable
 * attempts always increment `runtimeVerifyTriggers`.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  createCapabilityBridge,
  type CapabilityBridge,
  type CapabilityBridgeOptions,
  type ImpactedSymbolsContextResult,
  type RecordRunExperienceBridgeResult,
  type TurnOneRepoExperienceBridgeResult,
  type VerifyRuntimeIfApplicableResult,
} from "../harness/x3-capability-bridge.js";
import type { RunExperienceSummary } from "../harness/experience-compounding-hook.js";
import {
  shouldVerifyRuntimeForChanges,
  type RuntimeCheckOrchestratorOptions,
  type RuntimeVerificationReport,
} from "../runtime-verifier/index.js";

export interface LazyCapabilityBridgeRuntime {
  workspaceRoot: string;
  bridge: CapabilityBridge | null;
  bridgeOptions?: Omit<CapabilityBridgeOptions, "workspaceRoot">;
  turnOneInjected: boolean;
  runtimeVerifyTriggers: number;
  symbolGraphPivots: number;
  experienceRecorded: boolean;
  disposed: boolean;
}

export function createLazyCapabilityBridgeRuntime(input: {
  workspaceRoot: string;
  bridgeOptions?: Omit<CapabilityBridgeOptions, "workspaceRoot">;
}): LazyCapabilityBridgeRuntime {
  return {
    workspaceRoot: input.workspaceRoot,
    bridge: null,
    ...(input.bridgeOptions ? { bridgeOptions: input.bridgeOptions } : {}),
    turnOneInjected: false,
    runtimeVerifyTriggers: 0,
    symbolGraphPivots: 0,
    experienceRecorded: false,
    disposed: false,
  };
}

function ensureBridge(
  runtime: LazyCapabilityBridgeRuntime,
): CapabilityBridge | null {
  if (runtime.disposed) return null;
  if (runtime.bridge) return runtime.bridge;
  try {
    runtime.bridge = createCapabilityBridge({
      workspaceRoot: runtime.workspaceRoot,
      ...(runtime.bridgeOptions ?? {}),
    });
    return runtime.bridge;
  } catch {
    return null;
  }
}

/** Normalize workspace-relative paths for applicability matching. */
export function normalizeChangedPath(path: string): string {
  return path
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//u, "")
    .replace(/^\/+/u, "");
}

export function normalizeChangedPaths(
  paths: readonly string[],
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of paths) {
    const p = normalizeChangedPath(raw);
    if (!p || seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

function scoreEntrypoint(path: string): number {
  const base = path.split("/").pop() ?? path;
  if (/^server\./iu.test(base)) return 0;
  if (/^app\./iu.test(base)) return 1;
  if (/^main\./iu.test(base)) return 2;
  if (/^index\./iu.test(base)) return 3;
  if (/sse/iu.test(path)) return 4;
  if (/proxy/iu.test(path)) return 5;
  return 6;
}

/** Prefer root `server.*` / `app.*` over nested helpers for the boot command. */
export function pickRuntimeEntrypoint(
  matchedPaths: readonly string[],
): string | null {
  const ranked = [...matchedPaths]
    .map(normalizeChangedPath)
    .filter(Boolean)
    .sort(
      (a, b) =>
        scoreEntrypoint(a) - scoreEntrypoint(b) || a.length - b.length,
    );
  return ranked[0] ?? null;
}

function basenameOf(path: string): string {
  const parts = normalizeChangedPath(path).split("/");
  return parts[parts.length - 1] ?? path;
}

/**
 * Strong server/HTTP/SSE/proxy entrypoints from the X7-A live failure set.
 * Broader harness applicability also matches `index.*` / `main.*` / `routes/` —
 * those must NOT invent a default HTTP boot (breaks DiffVerifier tests).
 */
export function isStrongRuntimeEntrypoint(path: string): boolean {
  const rel = normalizeChangedPath(path);
  if (!rel) return false;
  const base = basenameOf(rel);
  if (/^server(\.[a-z0-9._-]+)?$/iu.test(base)) return true;
  if (/^app(\.[a-z0-9._-]+)?$/iu.test(base)) return true;
  if (/^sse([._-].*)?(\.[a-z0-9._-]+)?$/iu.test(base) || /^sse/iu.test(base)) {
    return true;
  }
  if (
    /^proxy([._-].*)?(\.[a-z0-9._-]+)?$/iu.test(base) ||
    /^proxy/iu.test(base)
  ) {
    return true;
  }
  if (/(^|\/)(sse|proxy|proxies)(\/|$)/iu.test(rel)) return true;
  return false;
}

function looksLikeSseOrServerPath(path: string): boolean {
  return (
    isStrongRuntimeEntrypoint(path) ||
    /event-stream/iu.test(path) ||
    /(^|\/)(routes|api)(\/|$)/iu.test(path)
  );
}

/**
 * Bounded default RuntimeCheck when the eval/runner did not wire a custom
 * check or `runRuntimeSelfCheck` hook. Boots the matched entrypoint on an
 * ephemeral PORT, probes `/health`, and (for server/SSE-ish paths) drains
 * `/api/events` as text/event-stream. Orchestrator teardown is guaranteed.
 */
export function buildDefaultRuntimeVerifyCheck(input: {
  workspaceRoot: string;
  matchedPaths: readonly string[];
  totalTimeoutMs?: number;
}): RuntimeCheckOrchestratorOptions {
  const entry = pickRuntimeEntrypoint(input.matchedPaths) ?? "server.mjs";
  const abs = join(input.workspaceRoot, entry);
  const isTs = /\.[cm]?tsx?$/iu.test(entry);
  // Prefer a real on-disk entrypoint; fall back to node even if missing so the
  // orchestrator still boots, fails crisp, and tears down cleanly.
  const bootPath = existsSync(abs) ? entry : entry;
  const command = isTs
    ? `npx --yes tsx@4.19.2 ${bootPath}`
    : `node ${bootPath}`;

  const endpoints: RuntimeCheckOrchestratorOptions["endpoints"] = [
    {
      name: "health",
      url: "http://127.0.0.1:${port}/health",
      httpAssertions: {
        expectStatus: 200,
        expectJson: true,
        expectJsonSubset: { ok: true },
      },
    },
  ];

  if (
    looksLikeSseOrServerPath(entry) ||
    input.matchedPaths.some(looksLikeSseOrServerPath)
  ) {
    endpoints.push({
      name: "sse-stream",
      url: "http://127.0.0.1:${port}/api/events",
      timeoutMs: 5_000,
      httpAssertions: {
        expectStatus: 200,
        expectEventStream: true,
        expectSseEvents: ["ready"],
      },
    });
  }

  return {
    id: "pre-finish-runtime-if-applicable",
    fallbackMode: "http",
    totalTimeoutMs: input.totalTimeoutMs ?? 20_000,
    start: {
      command,
      cwd: input.workspaceRoot,
      port: 0,
      ready: {
        kind: "http",
        url: "http://127.0.0.1:${port}/health",
      },
      readyTimeoutMs: 8_000,
    },
    endpoints,
  };
}

function synthesizeApplicableFailure(input: {
  matchedPaths: readonly string[];
  reason: string;
  latencyMs: number;
}): VerifyRuntimeIfApplicableResult {
  const report: RuntimeVerificationReport = {
    id: "pre-finish-runtime-if-applicable",
    passed: false,
    verdict: "fail",
    readyMs: null,
    totalMs: Math.max(0, Math.floor(input.latencyMs)),
    port: null,
    buildOk: null,
    endpoints: [],
    failingUrls: [],
    errors: [
      `runtime verify could not complete (${input.reason})`,
      `matched: ${input.matchedPaths.slice(0, 4).join(", ") || "(none)"}`,
    ],
    logTail: { stdout: "", stderr: "" },
    summary: `FAIL runtime-if-applicable: ${input.reason}`,
    summaryJson: JSON.stringify({
      passed: false,
      reason: input.reason,
      matchedPaths: input.matchedPaths,
    }),
  };
  const diagnostic = [
    `FAIL runtime verify (${input.reason})`,
    `matched: ${input.matchedPaths.slice(0, 4).join(", ") || "(none)"}`,
    "Repair the server/SSE/HTTP entrypoint, then re-verify before finishing.",
  ]
    .join("\n")
    .slice(0, 800);
  return {
    applicable: true,
    skipped: false,
    reason: "runtime_entrypoint_match",
    matchedPaths: [...input.matchedPaths],
    report,
    diagnostic,
    diagnosticTokens: Math.max(1, Math.ceil(diagnostic.length / 4)),
    latencyMs: Math.max(0, Math.floor(input.latencyMs)),
  };
}

/**
 * Turn-1 repo experience — user-context only (never system prefix).
 * Returns injection text or null when empty / error.
 */
export function lazyGetTurnOneRepoExperience(input: {
  runtime: LazyCapabilityBridgeRuntime;
  taskPrompt: string;
  maxTokens?: number;
}): TurnOneRepoExperienceBridgeResult | null {
  if (input.runtime.turnOneInjected) return null;
  const bridge = ensureBridge(input.runtime);
  if (!bridge) return null;
  try {
    const result = bridge.getTurnOneRepoExperience(
      input.runtime.workspaceRoot,
      input.taskPrompt,
      { maxTokens: input.maxTokens ?? 120 },
    );
    input.runtime.turnOneInjected = true;
    if (!result.injection || !result.injection.trim()) return null;
    return result;
  } catch {
    input.runtime.turnOneInjected = true;
    return null;
  }
}

/**
 * Mid-run SymbolGraph pivot context for a failing file (≤150 tokens).
 */
export function lazyGetImpactedSymbolsContext(input: {
  runtime: LazyCapabilityBridgeRuntime;
  failingFile: string;
  maxTokens?: number;
}): ImpactedSymbolsContextResult | null {
  const bridge = ensureBridge(input.runtime);
  if (!bridge) return null;
  try {
    const result = bridge.getImpactedSymbolsContext(
      input.failingFile,
      input.runtime.workspaceRoot,
      { maxTokens: input.maxTokens ?? 150 },
    );
    input.runtime.symbolGraphPivots += 1;
    return result;
  } catch {
    return null;
  }
}

/**
 * Pre-finish runtime verifier — only runs when changed paths look like
 * server/SSE/HTTP entrypoints. Always increments `runtimeVerifyTriggers`
 * when the applicability gate matches (including default-check / error paths).
 */
export async function lazyVerifyRuntimeIfApplicable(input: {
  runtime: LazyCapabilityBridgeRuntime;
  changedPaths: readonly string[];
  check?: RuntimeCheckOrchestratorOptions;
  maxDiagnosticTokens?: number;
}): Promise<VerifyRuntimeIfApplicableResult | null> {
  const changedPaths = normalizeChangedPaths(input.changedPaths);
  const decision = shouldVerifyRuntimeForChanges(changedPaths);
  if (!decision.applicable) {
    // Still call the bridge when available so telemetry fallbacks stay honest,
    // but never count a pure library skip as a trigger.
    const bridge = ensureBridge(input.runtime);
    if (!bridge) return null;
    try {
      return await bridge.verifyRuntimeIfApplicable(
        changedPaths,
        input.runtime.workspaceRoot,
        {
          maxDiagnosticTokens: input.maxDiagnosticTokens ?? 200,
          ...(input.check ? { check: input.check } : {}),
        },
      );
    } catch {
      return null;
    }
  }

  const started = Date.now();
  const bridge = ensureBridge(input.runtime);
  const hasHook =
    typeof input.runtime.bridgeOptions?.hooks?.runRuntimeSelfCheck ===
    "function";
  const strongMatched = decision.matchedPaths.filter(isStrongRuntimeEntrypoint);
  const check =
    input.check ??
    (hasHook
      ? undefined
      : strongMatched.length > 0
        ? buildDefaultRuntimeVerifyCheck({
            workspaceRoot: input.runtime.workspaceRoot,
            matchedPaths: strongMatched,
          })
        : undefined);

  // Ambiguous applicability (index/main/routes) without a wired check/hook:
  // preserve prior skip semantics — do not invent an HTTP boot.
  if (!check && !hasHook && strongMatched.length === 0) {
    if (!bridge) return null;
    try {
      return await bridge.verifyRuntimeIfApplicable(
        changedPaths,
        input.runtime.workspaceRoot,
        { maxDiagnosticTokens: input.maxDiagnosticTokens ?? 200 },
      );
    } catch {
      return null;
    }
  }

  if (!bridge) {
    input.runtime.runtimeVerifyTriggers += 1;
    return synthesizeApplicableFailure({
      matchedPaths:
        strongMatched.length > 0 ? strongMatched : decision.matchedPaths,
      reason: "capability_bridge_unavailable",
      latencyMs: Date.now() - started,
    });
  }

  try {
    const result = await bridge.verifyRuntimeIfApplicable(
      changedPaths,
      input.runtime.workspaceRoot,
      {
        maxDiagnosticTokens: input.maxDiagnosticTokens ?? 200,
        ...(check ? { check } : {}),
      },
    );
    if (result.applicable && !result.skipped) {
      input.runtime.runtimeVerifyTriggers += 1;
    } else if (strongMatched.length > 0) {
      // Strong server/SSE/proxy match but bridge skipped — fail closed.
      input.runtime.runtimeVerifyTriggers += 1;
      return synthesizeApplicableFailure({
        matchedPaths: strongMatched,
        reason: result.reason || "bridge_skipped_applicable_paths",
        latencyMs: result.latencyMs || Date.now() - started,
      });
    }
    return result;
  } catch (err) {
    // Missing check config / orchestrator errors must never crash the loop.
    // Strong entrypoints still count + surface a repair diagnostic.
    if (strongMatched.length === 0 && !input.check && !hasHook) {
      return null;
    }
    input.runtime.runtimeVerifyTriggers += 1;
    const reason =
      err instanceof Error && err.message
        ? err.message.slice(0, 160)
        : "runtime_verify_error";
    return synthesizeApplicableFailure({
      matchedPaths:
        strongMatched.length > 0 ? strongMatched : decision.matchedPaths,
      reason,
      latencyMs: Date.now() - started,
    });
  }
}

export function lazyRecordRunExperience(input: {
  runtime: LazyCapabilityBridgeRuntime;
  runSummary: RunExperienceSummary;
}): RecordRunExperienceBridgeResult | null {
  if (input.runtime.experienceRecorded) return null;
  // Only persist verified-passing runs (bridge also no-ops otherwise).
  if (!input.runSummary.verified || !input.runSummary.passed) return null;
  const bridge = ensureBridge(input.runtime);
  if (!bridge) return null;
  try {
    const result = bridge.recordRunExperience(
      input.runtime.workspaceRoot,
      input.runSummary,
    );
    input.runtime.experienceRecorded = true;
    return result;
  } catch {
    return null;
  }
}

export async function disposeLazyCapabilityBridge(
  runtime: LazyCapabilityBridgeRuntime,
): Promise<void> {
  if (runtime.disposed) return;
  runtime.disposed = true;
  const bridge = runtime.bridge;
  runtime.bridge = null;
  if (!bridge) return;
  try {
    await bridge.dispose();
  } catch {
    // ignore dispose errors
  }
}

/**
 * Collect sibling file paths from an impacted-symbols result for directives.
 */
export function collectSymbolGraphSiblingPaths(
  result: ImpactedSymbolsContextResult | null | undefined,
  failingFile: string,
): string[] {
  if (!result) return [];
  const failing = failingFile.trim().replace(/\\/g, "/").replace(/^\.\//u, "");
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string | undefined): void => {
    if (!raw) return;
    const p = raw.trim().replace(/\\/g, "/").replace(/^\.\//u, "");
    if (!p || p === failing || seen.has(p)) return;
    seen.add(p);
    out.push(p);
  };
  for (const path of result.importers) push(path);
  for (const path of result.dependencies) push(path);
  for (const ref of result.references) push(ref.path);
  for (const def of result.definitions) push(def.path);
  return out;
}

/**
 * Append SymbolGraph context into a mid-run / oscillation pivot message.
 */
export function appendSymbolGraphToPivot(
  baseMessage: string,
  symbols: ImpactedSymbolsContextResult | null,
): string {
  if (!symbols?.context?.trim()) return baseMessage;
  const block = symbols.context.trim();
  const combined = `${baseMessage}\nSymbolGraph impacted context:\n${block}`;
  // Keep pivot roughly bounded (~250 tokens + 150 tokens ≈ 1600 chars).
  const maxChars = 1_600;
  if (combined.length <= maxChars) return combined;
  return `${combined.slice(0, maxChars - 1)}…`;
}
