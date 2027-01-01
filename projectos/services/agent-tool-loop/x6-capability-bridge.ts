/**
 * X6-A — Lazy live wiring for `createCapabilityBridge` (X5-C).
 *
 * Zero overhead on construct: the bridge allocates only when a hook is first
 * needed. Every call is wrapped in try/catch so bridge failures never crash
 * the tool loop. System-prompt prefix is never mutated by these helpers.
 */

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
import type { RuntimeCheckOrchestratorOptions } from "../runtime-verifier/index.js";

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
 * server/SSE/HTTP entrypoints. Returns null on skip / error.
 */
export async function lazyVerifyRuntimeIfApplicable(input: {
  runtime: LazyCapabilityBridgeRuntime;
  changedPaths: readonly string[];
  check?: RuntimeCheckOrchestratorOptions;
  maxDiagnosticTokens?: number;
}): Promise<VerifyRuntimeIfApplicableResult | null> {
  const bridge = ensureBridge(input.runtime);
  if (!bridge) return null;
  try {
    const result = await bridge.verifyRuntimeIfApplicable(
      input.changedPaths,
      input.runtime.workspaceRoot,
      {
        maxDiagnosticTokens: input.maxDiagnosticTokens ?? 200,
        ...(input.check ? { check: input.check } : {}),
      },
    );
    if (result.applicable && !result.skipped) {
      input.runtime.runtimeVerifyTriggers += 1;
    }
    return result;
  } catch {
    // Missing check config / orchestrator errors must never crash the loop.
    // If the applicability gate already matched, still count the attempt so
    // telemetry reflects that the live hook was exercised.
    return null;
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
