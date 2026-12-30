import type {
  ApprovalDecision,
  ApprovalRequest,
} from "../harness/runtime-adapters/types.js";

export interface PendingCodingApproval {
  runId: string;
  approvalId: string;
  request: ApprovalRequest;
  createdAt: string;
  resolve: (decision: ApprovalDecision) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

export interface CodingApprovalRegistryOptions {
  /** Default wait before auto-deny when the UI never answers. */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 5 * 60_000;

/**
 * In-process park/resume for Path C `approval_request` events.
 * LocalApi resolves via `runId` + `approvalId`; cancel cleans up a whole run.
 */
export class CodingApprovalRegistry {
  private readonly pending = new Map<string, PendingCodingApproval>();
  private readonly timeoutMs: number;

  constructor(options: CodingApprovalRegistryOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  static key(runId: string, approvalId: string): string {
    return `${runId}::${approvalId}`;
  }

  has(runId: string, approvalId: string): boolean {
    return this.pending.has(CodingApprovalRegistry.key(runId, approvalId));
  }

  listPending(runId?: string): PendingCodingApproval[] {
    const all = [...this.pending.values()];
    return runId ? all.filter((entry) => entry.runId === runId) : all;
  }

  /**
   * Park until LocalApi resolves the approval or the timeout fires (deny).
   * Callers should race this against AbortSignal themselves when needed.
   */
  waitForDecision(
    runId: string,
    request: ApprovalRequest,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<ApprovalDecision> {
    const approvalId = request.requestId.trim();
    if (!approvalId) {
      return Promise.resolve("deny");
    }
    const key = CodingApprovalRegistry.key(runId, approvalId);
    const existing = this.pending.get(key);
    if (existing) {
      // Duplicate id — deny the prior waiter and replace.
      this.settle(key, "deny");
    }

    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    return new Promise<ApprovalDecision>((resolve, reject) => {
      const entry: PendingCodingApproval = {
        runId,
        approvalId,
        request,
        createdAt: new Date().toISOString(),
        resolve,
        reject,
      };
      if (timeoutMs > 0) {
        entry.timer = setTimeout(() => {
          this.settle(key, "deny");
        }, timeoutMs);
      }
      this.pending.set(key, entry);

      const onAbort = () => {
        const current = this.pending.get(key);
        if (!current) return;
        if (current.timer) clearTimeout(current.timer);
        this.pending.delete(key);
        reject(new Error("coding approval wait aborted"));
      };
      if (options.signal) {
        if (options.signal.aborted) {
          onAbort();
          return;
        }
        options.signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  }

  /**
   * Resolve a pending approval. Returns false when nothing was waiting
   * (already timed out, cancelled, or unknown id).
   */
  resolve(
    runId: string,
    approvalId: string,
    decision: ApprovalDecision,
  ): boolean {
    if (decision !== "allow" && decision !== "deny" && decision !== "allow-session") {
      return false;
    }
    return this.settle(CodingApprovalRegistry.key(runId, approvalId), decision);
  }

  /** Reject every waiter for a run (cancel / terminal failure). */
  cancelRun(runId: string, reason = "coding run cancelled"): void {
    for (const [key, entry] of [...this.pending.entries()]) {
      if (entry.runId !== runId) continue;
      if (entry.timer) clearTimeout(entry.timer);
      this.pending.delete(key);
      entry.reject(new Error(reason));
    }
  }

  clear(): void {
    for (const [key, entry] of [...this.pending.entries()]) {
      if (entry.timer) clearTimeout(entry.timer);
      this.pending.delete(key);
      entry.reject(new Error("coding approval registry cleared"));
    }
  }

  private settle(key: string, decision: ApprovalDecision): boolean {
    const entry = this.pending.get(key);
    if (!entry) return false;
    if (entry.timer) clearTimeout(entry.timer);
    this.pending.delete(key);
    entry.resolve(decision);
    return true;
  }
}
