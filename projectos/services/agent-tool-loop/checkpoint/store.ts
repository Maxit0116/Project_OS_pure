/**
 * Append-only JSONL step journal + atomic latest-snapshot store (AG-07).
 *
 * Layout (configurable):
 *   <workspaceRoot>/.projectos/runs/<runId>/steps.jsonl
 *   <workspaceRoot>/.projectos/runs/<runId>/latest-snapshot.json
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import type {
  CheckpointGitAnchor,
  CheckpointSnapshot,
  CheckpointStepRecord,
  CheckpointStoreOptions,
  CheckpointTokenUsage,
  LoadJournalResult,
} from "./types.js";

const JOURNAL_FILE = "steps.jsonl";
const SNAPSHOT_FILE = "latest-snapshot.json";

function safeRunId(runId: string): boolean {
  return runId.length > 0 && runId.length <= 200 && !/[\\/\0]/.test(runId);
}

function atomicJsonWrite(filePath: string, value: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tempPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(tempPath, filePath);
}

function defaultNow(): string {
  return new Date().toISOString();
}

function emptyUsage(): CheckpointTokenUsage {
  return { inputTokens: 0, outputTokens: 0, toolCalls: 0 };
}

function parseStepLine(line: string): CheckpointStepRecord | null {
  try {
    const parsed = JSON.parse(line) as CheckpointStepRecord;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      typeof parsed.step !== "number" ||
      !Number.isFinite(parsed.step) ||
      parsed.step < 1 ||
      typeof parsed.verifiedAt !== "string" ||
      !Array.isArray(parsed.messages) ||
      typeof parsed.tokenUsage !== "object" ||
      parsed.tokenUsage === null
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function resolveRunStateDirectory(options: {
  runId: string;
  workspaceRoot?: string;
  stateDirectory?: string;
}): string {
  if (options.stateDirectory) {
    return options.stateDirectory;
  }
  if (!options.workspaceRoot) {
    throw new Error(
      "CheckpointStore requires workspaceRoot or stateDirectory",
    );
  }
  return join(options.workspaceRoot, ".projectos", "runs", options.runId);
}

/**
 * Durable per-run checkpoint store.
 *
 * Journal lines are append-only. The latest snapshot is rewritten atomically
 * after each verified step so crash recovery can start from a consistent view
 * even when the trailing journal line is a partial write.
 */
export class CheckpointStore {
  readonly runId: string;
  readonly stateDirectory: string;
  readonly projectId?: string;
  private readonly now: () => string;

  constructor(options: CheckpointStoreOptions) {
    if (!safeRunId(options.runId)) {
      throw new Error(`Unsafe checkpoint runId: ${options.runId}`);
    }
    this.runId = options.runId;
    this.stateDirectory = resolveRunStateDirectory(options);
    if (options.projectId !== undefined) {
      this.projectId = options.projectId;
    }
    this.now = options.now ?? defaultNow;
    mkdirSync(this.stateDirectory, { recursive: true });
  }

  journalPath(): string {
    return join(this.stateDirectory, JOURNAL_FILE);
  }

  snapshotPath(): string {
    return join(this.stateDirectory, SNAPSHOT_FILE);
  }

  /**
   * Append a verified step to the JSONL journal and atomically update the
   * latest snapshot. Returns the written snapshot.
   */
  appendVerifiedStep(
    step: Omit<CheckpointStepRecord, "verifiedAt"> & { verifiedAt?: string },
    options?: {
      status?: CheckpointSnapshot["status"];
      stopReason?: string;
      workspaceRoot?: string;
      priorCompletedSideEffectIds?: readonly string[];
    },
  ): CheckpointSnapshot {
    if (!Number.isInteger(step.step) || step.step < 1) {
      throw new Error(`Invalid checkpoint step index: ${step.step}`);
    }

    const verifiedAt = step.verifiedAt ?? this.now();
    const record: CheckpointStepRecord = {
      step: step.step,
      verifiedAt,
      messages: step.messages,
      tokenUsage: step.tokenUsage ?? emptyUsage(),
      ...(step.toolCalls !== undefined ? { toolCalls: step.toolCalls } : {}),
      ...(step.toolResults !== undefined ? { toolResults: step.toolResults } : {}),
      ...(step.taskPlan !== undefined ? { taskPlan: step.taskPlan } : {}),
      ...(step.compactionSummary !== undefined
        ? { compactionSummary: step.compactionSummary }
        : {}),
      ...(step.gitAnchor !== undefined ? { gitAnchor: step.gitAnchor } : {}),
      ...(step.completedSideEffectIds !== undefined
        ? { completedSideEffectIds: step.completedSideEffectIds }
        : {}),
      ...(step.meta !== undefined ? { meta: step.meta } : {}),
    };

    const priorIds = options?.priorCompletedSideEffectIds
      ? [...options.priorCompletedSideEffectIds]
      : this.loadLatestSnapshot()?.completedSideEffectIds ?? [];
    const stepIds = record.completedSideEffectIds ?? [];
    const completedSideEffectIds = uniqueIds([...priorIds, ...stepIds]);

    appendFileSync(this.journalPath(), `${JSON.stringify(record)}\n`, "utf8");

    const snapshot: CheckpointSnapshot = {
      version: 1,
      runId: this.runId,
      ...(this.projectId !== undefined ? { projectId: this.projectId } : {}),
      ...(options?.workspaceRoot !== undefined
        ? { workspaceRoot: options.workspaceRoot }
        : {}),
      lastVerifiedStep: record.step,
      updatedAt: verifiedAt,
      state: record,
      completedSideEffectIds,
      status: options?.status ?? "running",
      ...(options?.stopReason !== undefined
        ? { stopReason: options.stopReason }
        : {}),
    };

    atomicJsonWrite(this.snapshotPath(), snapshot);
    return snapshot;
  }

  loadLatestSnapshot(): CheckpointSnapshot | null {
    const path = this.snapshotPath();
    if (!existsSync(path)) return null;
    try {
      const raw = readFileSync(path, "utf8");
      const parsed = JSON.parse(raw) as CheckpointSnapshot;
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        parsed.version !== 1 ||
        parsed.runId !== this.runId ||
        typeof parsed.lastVerifiedStep !== "number"
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  /**
   * Load the append-only journal, discarding a corrupt trailing line caused by
   * a mid-write crash. Earlier valid lines are preserved.
   */
  loadJournal(): LoadJournalResult {
    const path = this.journalPath();
    if (!existsSync(path)) {
      return { steps: [], recoveredCorruptTrailingLine: false };
    }

    const raw = readFileSync(path, "utf8");
    if (raw.length === 0) {
      return { steps: [], recoveredCorruptTrailingLine: false };
    }

    const endsWithNewline = raw.endsWith("\n");
    const lines = raw.split("\n");
    // Trailing empty string from final newline is not a corrupt line.
    if (endsWithNewline && lines.length > 0 && lines[lines.length - 1] === "") {
      lines.pop();
    }

    const steps: CheckpointStepRecord[] = [];
    let recoveredCorruptTrailingLine = false;
    let discardedTrailingFragment: string | undefined;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (line.trim() === "") continue;
      const parsed = parseStepLine(line);
      if (parsed) {
        steps.push(parsed);
        continue;
      }
      // Only the final line may be a partial crash write; earlier corrupt
      // lines are a hard integrity failure.
      if (i === lines.length - 1) {
        recoveredCorruptTrailingLine = true;
        discardedTrailingFragment = line;
        break;
      }
      throw new Error(
        `Corrupt checkpoint journal line ${i + 1} in ${path}`,
      );
    }

    const result: LoadJournalResult = {
      steps,
      recoveredCorruptTrailingLine,
    };
    if (discardedTrailingFragment !== undefined) {
      result.discardedTrailingFragment = discardedTrailingFragment;
    }
    return result;
  }

  /**
   * Resolve the last verified step, preferring the atomic snapshot and falling
   * back to the journal (with trailing-line recovery). When `rollbackToStep`
   * is set, returns that step's record if present.
   */
  loadVerifiedCheckpoint(rollbackToStep?: number): {
    snapshot: CheckpointSnapshot | null;
    step: CheckpointStepRecord | null;
    journal: LoadJournalResult;
  } {
    const journal = this.loadJournal();
    const snapshot = this.loadLatestSnapshot();

    if (rollbackToStep !== undefined) {
      const fromJournal = [...journal.steps]
        .reverse()
        .find((entry) => entry.step === rollbackToStep);
      if (!fromJournal) {
        return { snapshot, step: null, journal };
      }
      return { snapshot, step: fromJournal, journal };
    }

    if (snapshot) {
      // Prefer snapshot when it matches a journal entry or is ahead of a
      // truncated trailing write (snapshot written after a complete append).
      const matching = journal.steps.find(
        (entry) => entry.step === snapshot.lastVerifiedStep,
      );
      if (matching) {
        return { snapshot, step: matching, journal };
      }
      // Snapshot may be newer than truncated journal (append succeeded,
      // process died before fsync of an incomplete next line — or journal
      // lost trailing verified line). Trust snapshot.state.
      return { snapshot, step: snapshot.state, journal };
    }

    const last = journal.steps[journal.steps.length - 1] ?? null;
    return { snapshot: null, step: last, journal };
  }

  /** Collect completed side-effect ids through `throughStep` (inclusive). */
  collectCompletedSideEffectIds(throughStep: number): string[] {
    const journal = this.loadJournal();
    const ids: string[] = [];
    for (const entry of journal.steps) {
      if (entry.step > throughStep) break;
      if (entry.completedSideEffectIds) {
        ids.push(...entry.completedSideEffectIds);
      }
    }
    // Snapshot may hold ids if journal trailing line was lost.
    const snapshot = this.loadLatestSnapshot();
    if (
      snapshot &&
      snapshot.lastVerifiedStep <= throughStep &&
      snapshot.completedSideEffectIds.length > 0
    ) {
      return uniqueIds([...ids, ...snapshot.completedSideEffectIds]);
    }
    return uniqueIds(ids);
  }

  /**
   * Atomically rewrite the latest snapshot (no journal append). Used to mark
   * terminal resume status or refresh cumulative side-effect ids.
   */
  writeSnapshot(snapshot: CheckpointSnapshot): CheckpointSnapshot {
    if (snapshot.runId !== this.runId) {
      throw new Error(
        `Snapshot runId mismatch: expected ${this.runId}, got ${snapshot.runId}`,
      );
    }
    atomicJsonWrite(this.snapshotPath(), snapshot);
    return snapshot;
  }

  markStatus(input: {
    status: CheckpointSnapshot["status"];
    stopReason?: string;
    completedSideEffectIds?: readonly string[];
    updatedAt?: string;
  }): CheckpointSnapshot | null {
    const latest = this.loadLatestSnapshot();
    if (!latest) return null;
    const next: CheckpointSnapshot = {
      ...latest,
      status: input.status,
      updatedAt: input.updatedAt ?? this.now(),
      completedSideEffectIds: uniqueIds([
        ...latest.completedSideEffectIds,
        ...(input.completedSideEffectIds ?? []),
      ]),
    };
    if (input.stopReason !== undefined) {
      next.stopReason = input.stopReason;
    }
    return this.writeSnapshot(next);
  }
}

function uniqueIds(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function mergeGitAnchor(
  base: CheckpointGitAnchor | undefined,
  patch: CheckpointGitAnchor | undefined,
): CheckpointGitAnchor | undefined {
  if (!base && !patch) return undefined;
  return {
    ...(base?.headSha !== undefined ? { headSha: base.headSha } : {}),
    ...(base?.stashRef !== undefined ? { stashRef: base.stashRef } : {}),
    ...(base?.dirtyFiles !== undefined ? { dirtyFiles: base.dirtyFiles } : {}),
    ...(patch?.headSha !== undefined ? { headSha: patch.headSha } : {}),
    ...(patch?.stashRef !== undefined ? { stashRef: patch.stashRef } : {}),
    ...(patch?.dirtyFiles !== undefined ? { dirtyFiles: patch.dirtyFiles } : {}),
  };
}
