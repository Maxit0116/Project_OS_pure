/**
 * Organization v2 — Clean-Context Independent Verification Gate (Phase A3).
 *
 * Evaluates deliverable solely against contract + diff/output in a clean
 * context (zero upstream chat pollution). Enforces 2-strike circuit breaker:
 * attemptCount >= maxRetries (default 2) → circuit_open + DecisionCard.
 * Architectural scope breach escalates immediately.
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import {
  createDecisionCardId,
  type DecisionCard,
  type GateId,
  type IsoTimestamp,
  type VerificationGate,
} from "../../contracts/organization-v2.js";
import type { OrganizationV2Store } from "./store.js";
import type { OrgV2EventBus } from "./ws-events.js";

export type GateObjectiveSignals = {
  /** Objective verifier results keyed by kind (compile / unit_test / …). */
  verifiers?: Record<string, boolean>;
  /** Optional path to a JSON deliverable evaluated in clean context. */
  deliverableUri?: string;
  /** Diff / output text available to the clean verifier (no chat history). */
  diffOrOutput?: string;
  /** Force an architectural scope-breach escalation. */
  architecturalScopeBreach?: boolean;
  /** Injected pass/fail for unit tests (overrides file/verifier heuristics). */
  forcePass?: boolean;
};

export type RunGateResult = {
  gate: VerificationGate;
  decisionCard?: DecisionCard;
  cleanContext: {
    mode: VerificationGate["cleanContextSpec"]["mode"];
    forbidSharedChatHistory: true;
    /** Always empty — clean context never carries upstream chat. */
    sharedChatHistory: readonly never[];
    pinnedInputUris: string[];
  };
  attempt: number;
  circuitOpen: boolean;
};

export type VerificationGateRunnerOptions = {
  store: OrganizationV2Store;
  events?: OrgV2EventBus;
  now?: () => IsoTimestamp;
  createDecisionId?: () => DecisionCard["id"];
  workspaceRoot?: string;
};

function resolvePath(uri: string, workspaceRoot?: string): string {
  if (isAbsolute(uri)) return uri;
  if (workspaceRoot) return join(workspaceRoot, uri);
  return uri;
}

function evaluateClean(
  gate: VerificationGate,
  signals: GateObjectiveSignals,
  workspaceRoot?: string,
): { passed: boolean; errorSummary?: string; scopeBreach: boolean } {
  if (signals.architecturalScopeBreach) {
    return {
      passed: false,
      errorSummary: "architectural_scope_breach",
      scopeBreach: true,
    };
  }
  if (typeof signals.forcePass === "boolean") {
    return {
      passed: signals.forcePass,
      ...(signals.forcePass ? {} : { errorSummary: "forced_fail" }),
      scopeBreach: false,
    };
  }

  // Clean context: only pinned inputs + optional deliverable / objective signals.
  // Never consult shared chat history (enforced by empty sharedChatHistory).
  for (const uri of gate.cleanContextSpec.pinnedInputUris) {
    const path = resolvePath(uri, workspaceRoot);
    if (!existsSync(path)) {
      return {
        passed: false,
        errorSummary: `pinned_input_missing:${uri}`,
        scopeBreach: false,
      };
    }
  }

  if (signals.deliverableUri) {
    const path = resolvePath(signals.deliverableUri, workspaceRoot);
    if (!existsSync(path)) {
      return {
        passed: false,
        errorSummary: `deliverable_missing:${signals.deliverableUri}`,
        scopeBreach: false,
      };
    }
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
      if (
        raw &&
        typeof raw === "object" &&
        !Array.isArray(raw) &&
        (raw as { ok?: unknown }).ok === false
      ) {
        return {
          passed: false,
          errorSummary: "deliverable_ok_false",
          scopeBreach: false,
        };
      }
    } catch (error) {
      return {
        passed: false,
        errorSummary: `deliverable_parse_error:${
          error instanceof Error ? error.message : String(error)
        }`,
        scopeBreach: false,
      };
    }
  }

  if (signals.verifiers) {
    const failed = Object.entries(signals.verifiers)
      .filter(([, ok]) => !ok)
      .map(([kind]) => kind);
    if (failed.length > 0) {
      return {
        passed: false,
        errorSummary: `verifier_failed:${failed.join(",")}`,
        scopeBreach: false,
      };
    }
  }

  if (
    signals.diffOrOutput !== undefined &&
    /SCOPE_BREACH|architectural.?scope/iu.test(signals.diffOrOutput)
  ) {
    return {
      passed: false,
      errorSummary: "architectural_scope_breach",
      scopeBreach: true,
    };
  }

  return { passed: true, scopeBreach: false };
}

function buildEscalationCard(
  gate: VerificationGate,
  reason: string,
  now: IsoTimestamp,
  id: DecisionCard["id"],
): DecisionCard {
  return {
    schemaVersion: 1,
    id,
    orgId: gate.orgId,
    cloneId: gate.cloneId,
    variant: reason === "architectural_scope_breach" ? "conflict" : "approval",
    severity: "irreversible_high_risk",
    title: {
      en:
        reason === "architectural_scope_breach"
          ? "Verification scope breach — Founder review"
          : "Verification circuit open — Founder review",
      zh:
        reason === "architectural_scope_breach"
          ? "验证范围越界 — 需创始人审阅"
          : "验证断路 — 需创始人审阅",
    },
    body: {
      en: `Gate ${gate.id} opened the circuit after ${gate.attemptCount} attempt(s). Reason: ${reason}`,
      zh: `闸门 ${gate.id} 在 ${gate.attemptCount} 次尝试后断路。原因：${reason}`,
    },
    spotlight: { cloneId: gate.cloneId },
    actions: [
      {
        id: "accept",
        label: { en: "Accept / override", zh: "采纳 / 覆盖" },
      },
      {
        id: "reject",
        label: { en: "Reject", zh: "驳回" },
      },
      {
        id: "ask_more",
        label: { en: "Ask more", zh: "追问" },
      },
    ],
    sourceRefs: [`gate:${gate.id}`, `reason:${reason}`],
    status: "open",
    createdAt: now,
  };
}

export class VerificationGateRunner {
  private readonly store: OrganizationV2Store;
  private readonly events: OrgV2EventBus | undefined;
  private readonly now: () => IsoTimestamp;
  private readonly newDecisionId: () => DecisionCard["id"];
  private readonly workspaceRoot: string | undefined;

  constructor(options: VerificationGateRunnerOptions) {
    this.store = options.store;
    this.events = options.events;
    this.now = options.now ?? (() => new Date().toISOString());
    this.newDecisionId =
      options.createDecisionId ?? (() => createDecisionCardId());
    this.workspaceRoot = options.workspaceRoot;
  }

  async runGate(
    gateId: GateId,
    signals: GateObjectiveSignals = {},
  ): Promise<RunGateResult> {
    const existing = this.store.readGate(gateId);
    if (!existing) {
      throw new Error(`Unknown verification gate: ${gateId}`);
    }
    if (!existing.cleanContextSpec.forbidSharedChatHistory) {
      throw new Error(
        `Gate ${gateId} must set forbidSharedChatHistory=true (clean context)`,
      );
    }
    if (existing.status === "circuit_open" || existing.status === "passed") {
      const existingCard = existing.escalatedDecisionCardId
        ? this.store.readDecision(existing.escalatedDecisionCardId)
        : null;
      return {
        gate: existing,
        ...(existingCard ? { decisionCard: existingCard } : {}),
        cleanContext: {
          mode: existing.cleanContextSpec.mode,
          forbidSharedChatHistory: true,
          sharedChatHistory: [],
          pinnedInputUris: [...existing.cleanContextSpec.pinnedInputUris],
        },
        attempt: existing.attemptCount,
        circuitOpen: existing.status === "circuit_open",
      };
    }

    const timestamp = this.now();
    const running = this.store.writeGate({
      ...existing,
      status: "running",
      updatedAt: timestamp,
    });
    this.emitGate(running);

    const clone = this.store.readClone(running.cloneId);
    if (clone && clone.status !== "verifying") {
      this.store.writeClone({
        ...clone,
        status: "verifying",
        updatedAt: timestamp,
      });
      this.events?.publish({
        type: "clone.status",
        cloneId: clone.id,
        status: "verifying",
        ts: timestamp,
      });
    }

    const evaluation = evaluateClean(running, signals, this.workspaceRoot);
    const attemptCount = running.attemptCount + 1;
    const maxRetries = running.maxRetries ?? 2;

    let gate: VerificationGate;
    let decisionCard: DecisionCard | undefined;
    let circuitOpen = false;

    if (evaluation.passed) {
      gate = this.store.writeGate({
        ...running,
        attemptCount,
        status: "passed",
        lastErrorSummary: undefined,
        updatedAt: this.now(),
      });
      if (clone) {
        this.store.writeClone({
          ...clone,
          status: "running",
          updatedAt: this.now(),
        });
        this.events?.publish({
          type: "clone.status",
          cloneId: clone.id,
          status: "running",
          ts: this.now(),
        });
      }
    } else if (
      evaluation.scopeBreach ||
      attemptCount >= maxRetries
    ) {
      circuitOpen = true;
      const reason =
        evaluation.errorSummary ??
        (evaluation.scopeBreach
          ? "architectural_scope_breach"
          : "max_retries_exhausted");
      decisionCard = this.store.writeDecision(
        buildEscalationCard(
          { ...running, attemptCount },
          reason,
          this.now(),
          this.newDecisionId(),
        ),
      );
      this.events?.publish({
        type: "decision.upsert",
        card: decisionCard,
        ts: this.now(),
      });
      gate = this.store.writeGate({
        ...running,
        attemptCount,
        status: "circuit_open",
        lastErrorSummary: reason,
        escalatedDecisionCardId: decisionCard.id,
        updatedAt: this.now(),
      });
      if (clone) {
        this.store.writeClone({
          ...clone,
          status: "awaiting_human",
          updatedAt: this.now(),
        });
        this.events?.publish({
          type: "clone.status",
          cloneId: clone.id,
          status: "awaiting_human",
          ts: this.now(),
        });
      }
    } else {
      gate = this.store.writeGate({
        ...running,
        attemptCount,
        status: "failed",
        lastErrorSummary: evaluation.errorSummary,
        updatedAt: this.now(),
      });
      if (clone) {
        this.store.writeClone({
          ...clone,
          status: "running",
          updatedAt: this.now(),
        });
        this.events?.publish({
          type: "clone.status",
          cloneId: clone.id,
          status: "running",
          ts: this.now(),
        });
      }
    }

    this.emitGate(gate);

    return {
      gate,
      ...(decisionCard ? { decisionCard } : {}),
      cleanContext: {
        mode: gate.cleanContextSpec.mode,
        forbidSharedChatHistory: true,
        sharedChatHistory: [],
        pinnedInputUris: [...gate.cleanContextSpec.pinnedInputUris],
      },
      attempt: attemptCount,
      circuitOpen,
    };
  }

  private emitGate(gate: VerificationGate): void {
    this.events?.publish({
      type: "gate.status",
      gate,
      ts: this.now(),
    });
  }
}

export function createVerificationGateRunner(
  options: VerificationGateRunnerOptions,
): VerificationGateRunner {
  return new VerificationGateRunner(options);
}
