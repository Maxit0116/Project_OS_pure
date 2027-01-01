/**
 * X10-A — Parallel Read-Only Tool Batching.
 *
 * When the model returns multiple read-only tool calls in a single turn
 * (`read_file`, `glob`, `grep`, read-only LSP/symbol queries), execute them
 * concurrently with a bounded concurrency pool, preserve deterministic result
 * ordering matching the original tool-call sequence / IDs, and deduplicate
 * identical redundant reads within the same batch.
 *
 * Mutating tools (`edit_file`, `write_file`, `bash`, …) stay strictly
 * sequential and are never admitted into this batch helper.
 */

import { createHash } from "node:crypto";

import type {
  AgentToolCallRequest,
  AgentToolCallResult,
} from "./types.js";

/** Default pool size for concurrent read-only tool execution. */
export const PARALLEL_READ_CONCURRENCY = 5;

/** Soft bounds — callers may pass 4–6; we clamp into this range. */
export const PARALLEL_READ_CONCURRENCY_MIN = 4;
export const PARALLEL_READ_CONCURRENCY_MAX = 6;

export interface ParallelReadTelemetry {
  /** How many parallel read-only batches ran this run. */
  parallelReadBatches: number;
  /** How many individual read-only calls executed inside those batches. */
  parallelReadCalls: number;
  /** How many duplicate read calls were short-circuited via dedupe. */
  parallelReadDeduped: number;
}

export function createParallelReadTelemetry(): ParallelReadTelemetry {
  return {
    parallelReadBatches: 0,
    parallelReadCalls: 0,
    parallelReadDeduped: 0,
  };
}

export function clampParallelReadConcurrency(raw: number | undefined): number {
  const n =
    typeof raw === "number" && Number.isFinite(raw)
      ? Math.floor(raw)
      : PARALLEL_READ_CONCURRENCY;
  return Math.max(
    PARALLEL_READ_CONCURRENCY_MIN,
    Math.min(PARALLEL_READ_CONCURRENCY_MAX, n),
  );
}

/**
 * Stable fingerprint for deduplicating identical read-only calls within one
 * batch. Uses tool name + sorted JSON of arguments.
 */
export function fingerprintReadOnlyCall(call: AgentToolCallRequest): string {
  const args = call.arguments ?? {};
  const keys = Object.keys(args).sort();
  const normalized: Record<string, unknown> = {};
  for (const key of keys) {
    normalized[key] = args[key];
  }
  const payload = `${call.name}\0${JSON.stringify(normalized)}`;
  return createHash("sha256").update(payload).digest("hex").slice(0, 24);
}

function cloneResultForCallId(
  template: AgentToolCallResult,
  callId: string,
): AgentToolCallResult {
  return {
    ...template,
    callId,
    ...(template.data ? { data: { ...template.data } } : {}),
    ...(template.fileDiffs
      ? { fileDiffs: template.fileDiffs.map((d) => ({ ...d })) }
      : {}),
    ...(template.verification
      ? { verification: { ...template.verification } }
      : {}),
  };
}

/**
 * Run an async pool over `items` with bounded concurrency. Results are
 * returned in the same order as `items`.
 */
export async function mapPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const cap = Math.max(1, Math.min(concurrency, items.length || 1));
  const results = new Array<R>(items.length);
  let next = 0;

  const runners = Array.from({ length: Math.min(cap, items.length) }, async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index]!, index);
    }
  });

  await Promise.all(runners);
  return results;
}

export interface ParallelReadBatchInput {
  calls: readonly AgentToolCallRequest[];
  executeOne: (call: AgentToolCallRequest) => Promise<AgentToolCallResult>;
  concurrency?: number;
  telemetry?: ParallelReadTelemetry;
}

/**
 * Execute a batch of read-only tool calls with:
 * - bounded concurrency (default 5, clamped 4–6)
 * - dedupe of identical (name + args) calls within the batch
 * - deterministic result ordering matching the original call sequence
 */
export async function executeParallelReadOnlyBatch(
  input: ParallelReadBatchInput,
): Promise<AgentToolCallResult[]> {
  const { calls } = input;
  if (calls.length === 0) return [];

  const concurrency = clampParallelReadConcurrency(input.concurrency);
  const telemetry = input.telemetry;

  if (telemetry) {
    telemetry.parallelReadBatches += 1;
    telemetry.parallelReadCalls += calls.length;
  }

  // Group by fingerprint; first call in each group is the leader that runs.
  const fingerprintByIndex = calls.map((c) => fingerprintReadOnlyCall(c));
  const leaderIndexByFp = new Map<string, number>();
  const leaders: { call: AgentToolCallRequest; index: number }[] = [];

  for (let i = 0; i < calls.length; i += 1) {
    const fp = fingerprintByIndex[i]!;
    if (!leaderIndexByFp.has(fp)) {
      leaderIndexByFp.set(fp, i);
      leaders.push({ call: calls[i]!, index: i });
    } else if (telemetry) {
      telemetry.parallelReadDeduped += 1;
    }
  }

  const leaderResults = await mapPool(leaders, concurrency, async (leader) =>
    input.executeOne(leader.call),
  );

  const resultByLeaderIndex = new Map<number, AgentToolCallResult>();
  for (let i = 0; i < leaders.length; i += 1) {
    resultByLeaderIndex.set(leaders[i]!.index, leaderResults[i]!);
  }

  // Materialize results in original call order; clones for deduped followers.
  return calls.map((call, index) => {
    const fp = fingerprintByIndex[index]!;
    const leaderIndex = leaderIndexByFp.get(fp)!;
    const leaderResult = resultByLeaderIndex.get(leaderIndex)!;
    if (leaderIndex === index) {
      // Ensure callId matches even if the executor echoed a different id.
      return leaderResult.callId === call.id
        ? leaderResult
        : cloneResultForCallId(leaderResult, call.id);
    }
    return cloneResultForCallId(leaderResult, call.id);
  });
}

/**
 * Partition tool calls into read-only vs mutating using a predicate, then
 * execute read-only in parallel (bounded) and mutating strictly sequential.
 * Final results preserve the original call order.
 */
export async function executeToolCallsWithParallelReads(input: {
  toolCalls: readonly AgentToolCallRequest[];
  isReadOnly: (name: string) => boolean;
  executeOne: (call: AgentToolCallRequest) => Promise<AgentToolCallResult>;
  concurrency?: number;
  telemetry?: ParallelReadTelemetry;
}): Promise<AgentToolCallResult[]> {
  const readOnly = input.toolCalls.filter((c) => input.isReadOnly(c.name));
  const mutating = input.toolCalls.filter((c) => !input.isReadOnly(c.name));

  const results: AgentToolCallResult[] = [];

  if (readOnly.length > 0) {
    const parallel = await executeParallelReadOnlyBatch({
      calls: readOnly,
      executeOne: input.executeOne,
      ...(input.concurrency !== undefined
        ? { concurrency: input.concurrency }
        : {}),
      ...(input.telemetry ? { telemetry: input.telemetry } : {}),
    });
    results.push(...parallel);
  }

  for (const call of mutating) {
    results.push(await input.executeOne(call));
  }

  const byId = new Map(results.map((r) => [r.callId, r]));
  return input.toolCalls.map((call) => {
    const found = byId.get(call.id);
    if (found) return found;
    return {
      callId: call.id,
      toolName: call.name,
      ok: false,
      isError: true,
      content: "Tool call was not executed",
      durationMs: 0,
    };
  });
}
