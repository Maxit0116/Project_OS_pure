/**
 * Local node-level ACL + RunBinding freeze/invalidation helpers.
 *
 * Scope (local / contract-tested only — not the full live ACL matrix):
 * - Credential refs must be in frozen RunBinding.permissionSet
 * - High-risk connector/actions require HITL when freeze.requireHitlForHighRisk
 * - Frozen budget ceilings are enforced at consumption time
 * - Approval context digests invalidate when freeze drifts
 *
 * No OAuth / live SaaS — pure freeze checks for LocalApi + settle/runtime.
 */
import type { LoopRunBinding } from "../contracts/loop-task-materials.js";
import {
  assertCredentialAllowedByFreeze,
  digestRunApprovalContext,
  type FrozenRunBudget,
} from "./loop-run-binding.js";
import { capabilityRequiresHighRiskAuth } from "./loop-connectors/dispatch.js";
import type { LoopConnectorRiskClass } from "./loop-connectors/types.js";

export type LoopNodeAclDenialCode =
  | "acl_denied"
  | "hitl_required"
  | "budget_exceeded"
  | "freeze_missing"
  | "freeze_invalidated";

export type LoopNodeAclResult =
  | { ok: true }
  | { ok: false; code: LoopNodeAclDenialCode; reason: string };

/**
 * Node-scoped credential ACL: same fail-closed freeze as settle, with nodeId
 * in the denial reason for observability.
 */
export function assertNodeCredentialAllowed(input: {
  binding: LoopRunBinding | undefined;
  nodeId: string;
  credentialRefId: string | undefined;
}): LoopNodeAclResult {
  const freeze = assertCredentialAllowedByFreeze(
    input.binding,
    input.credentialRefId,
  );
  if (freeze.ok) return { ok: true };
  return {
    ok: false,
    code: input.binding?.permissionSet ? "acl_denied" : "freeze_missing",
    reason: `node ${input.nodeId}: ${freeze.reason}`,
  };
}

/**
 * When RunBinding.permissionSet.requireHitlForHighRisk is frozen (always true
 * on production snapshots), high-risk capabilities need a live HITL approval.
 * Catalog high-risk sealing remains independent; this ties the freeze to the node.
 */
export function assertNodeHighRiskHitl(input: {
  binding: LoopRunBinding | undefined;
  nodeId: string;
  risk: LoopConnectorRiskClass;
  vendorHighRiskDefaultOff?: boolean;
  /** True when a current approval binding covers this action node. */
  hasLiveHitlApproval: boolean;
}): LoopNodeAclResult {
  const needsHighRisk = capabilityRequiresHighRiskAuth(
    input.risk,
    input.vendorHighRiskDefaultOff,
  );
  if (!needsHighRisk) return { ok: true };

  if (!input.binding) {
    return {
      ok: false,
      code: "freeze_missing",
      reason: `node ${input.nodeId}: high-risk action requires RunBinding freeze`,
    };
  }
  if (!input.binding.permissionSet) {
    return {
      ok: false,
      code: "freeze_missing",
      reason: `node ${input.nodeId}: high-risk action requires frozen permissionSet (optional ≠ allow-all)`,
    };
  }
  if (input.binding.permissionSet.requireHitlForHighRisk !== true) {
    // Schema currently literal true; still fail-closed if somehow absent.
    return {
      ok: false,
      code: "acl_denied",
      reason: `node ${input.nodeId}: frozen permissionSet missing requireHitlForHighRisk`,
    };
  }
  if (!input.hasLiveHitlApproval) {
    return {
      ok: false,
      code: "hitl_required",
      reason: `node ${input.nodeId}: high-risk action blocked until HITL approval (RunBinding freeze)`,
    };
  }
  return { ok: true };
}

/**
 * Enforce frozen budget ceilings. Missing budget on an instance that already
 * carries a RunBinding fail-closes (optional ≠ unlimited).
 */
export function assertNodeBudgetAllowed(input: {
  binding: LoopRunBinding | undefined;
  usage: Partial<FrozenRunBudget> & {
    rounds?: number;
    retries?: number;
    agentCalls?: number;
    agentCallDepth?: number;
  };
}): LoopNodeAclResult {
  if (!input.binding) return { ok: true };
  const budget = input.binding.budget;
  if (!budget) {
    return {
      ok: false,
      code: "freeze_missing",
      reason: "RunBinding present but budget was not frozen (optional ≠ unlimited)",
    };
  }
  const rounds = input.usage.rounds ?? input.usage.maxRounds ?? 0;
  const retries = input.usage.retries ?? input.usage.maxRetries ?? 0;
  const agentCalls = input.usage.agentCalls ?? input.usage.maxAgentCalls ?? 0;
  const agentCallDepth =
    input.usage.agentCallDepth ?? input.usage.maxAgentCallDepth ?? 0;
  if (rounds > budget.maxRounds) {
    return {
      ok: false,
      code: "budget_exceeded",
      reason: `Frozen budget maxRounds=${budget.maxRounds} exceeded (usage=${rounds})`,
    };
  }
  if (retries > budget.maxRetries) {
    return {
      ok: false,
      code: "budget_exceeded",
      reason: `Frozen budget maxRetries=${budget.maxRetries} exceeded (usage=${retries})`,
    };
  }
  if (agentCalls > budget.maxAgentCalls) {
    return {
      ok: false,
      code: "budget_exceeded",
      reason: `Frozen budget maxAgentCalls=${budget.maxAgentCalls} exceeded (usage=${agentCalls})`,
    };
  }
  if (agentCallDepth > budget.maxAgentCallDepth) {
    return {
      ok: false,
      code: "budget_exceeded",
      reason: `Frozen budget maxAgentCallDepth=${budget.maxAgentCallDepth} exceeded (usage=${agentCallDepth})`,
    };
  }
  return { ok: true };
}

/**
 * Compare a previously frozen approval-context digest to the live RunBinding.
 * Drift → invalidated (materials / definition / code / budget / permission).
 */
export function assertRunBindingFreezeCurrent(input: {
  binding: LoopRunBinding | undefined;
  /** Digest captured when approval / settle was authorized. */
  expectedApprovalContextDigest?: string;
}): LoopNodeAclResult {
  if (!input.expectedApprovalContextDigest) return { ok: true };
  if (!input.binding) {
    return {
      ok: false,
      code: "freeze_invalidated",
      reason: "RunBinding missing — prior freeze digest cannot be verified",
    };
  }
  const live = digestRunApprovalContext(input.binding);
  if (live !== input.expectedApprovalContextDigest) {
    return {
      ok: false,
      code: "freeze_invalidated",
      reason:
        "RunBinding freeze drifted (materials/definition/code/budget/permission) — prior authorization invalidated",
    };
  }
  return { ok: true };
}

/**
 * Combined gate used at connector settle / action consumption.
 * Order: freeze integrity → credential ACL → high-risk HITL.
 */
export function assertNodeActionAcl(input: {
  binding: LoopRunBinding | undefined;
  nodeId: string;
  credentialRefId?: string;
  risk?: LoopConnectorRiskClass;
  vendorHighRiskDefaultOff?: boolean;
  hasLiveHitlApproval?: boolean;
  expectedApprovalContextDigest?: string;
}): LoopNodeAclResult {
  const freeze = assertRunBindingFreezeCurrent({
    binding: input.binding,
    ...(input.expectedApprovalContextDigest
      ? { expectedApprovalContextDigest: input.expectedApprovalContextDigest }
      : {}),
  });
  if (!freeze.ok) return freeze;

  const cred = assertNodeCredentialAllowed({
    binding: input.binding,
    nodeId: input.nodeId,
    credentialRefId: input.credentialRefId,
  });
  if (!cred.ok) return cred;

  if (input.risk !== undefined) {
    const hitl = assertNodeHighRiskHitl({
      binding: input.binding,
      nodeId: input.nodeId,
      risk: input.risk,
      ...(input.vendorHighRiskDefaultOff !== undefined
        ? { vendorHighRiskDefaultOff: input.vendorHighRiskDefaultOff }
        : {}),
      hasLiveHitlApproval: input.hasLiveHitlApproval === true,
    });
    if (!hitl.ok) return hitl;
  }

  return { ok: true };
}
