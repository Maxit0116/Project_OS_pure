/**
 * Local node-level ACL + RunBinding freeze/invalidation — contract only.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { LoopGraphDocument, LoopSpec } from "../contracts/loop-graph.js";
import {
  assertNodeActionAcl,
  assertNodeBudgetAllowed,
  assertNodeCredentialAllowed,
  assertNodeHighRiskHitl,
  assertRunBindingFreezeCurrent,
} from "./loop-node-acl.js";
import {
  buildRunBindingSnapshot,
  digestRunApprovalContext,
} from "./loop-run-binding.js";

const disposable: string[] = [];

afterEach(() => {
  for (const root of disposable.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

function minimalSpec(): LoopSpec {
  return {
    version: "spec_acl_1",
    graphRevision: 1,
    goal: "acl",
    nodes: [
      {
        id: "n_impl",
        role: "coder",
        type: "agent",
        goal: "do",
        constraints: [],
        inputs: [],
        outputs: [],
        acceptance: [],
      },
    ],
    edges: [],
    acceptance: [],
    retryPolicy: { maxAutoRetries: 1, retryOn: [] },
    stopPolicy: { maxRounds: 3 },
    permissions: [],
    openQuestions: [],
  };
}

function minimalDoc(spec: LoopSpec): LoopGraphDocument {
  return {
    id: "loop_acl",
    projectId: "proj_1",
    title: "ACL",
    createdAt: "2026-11-10T00:00:00.000Z",
    updatedAt: "2026-11-10T00:00:00.000Z",
    draft: {
      revision: 1,
      graphPrompt: "acl",
      nodes: [
        {
          id: "n_saas",
          title: "SaaS",
          prompt: "x",
          type: "action",
          actionIntegration: "gmail",
          actionOperation: "messages_search",
          position: { x: 0, y: 0 },
          timeoutMs: 60_000,
          credentialRefId: "cred_ref_only",
        },
      ],
      edges: [],
    },
    approvedSpec: spec,
    instances: [],
  };
}

function bindingFor(root: string) {
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/a.ts"), "export {}\n");
  return buildRunBindingSnapshot({
    projectId: "proj_1",
    workspaceRoot: root,
    document: minimalDoc(minimalSpec()),
    spec: minimalSpec(),
    createdAt: "2026-11-10T00:00:00.000Z",
    launchKind: "manual",
  });
}

describe("loop-node-acl", () => {
  it("allows frozen credential and denies unknown ref at node scope", () => {
    const root = mkdtempSync(join(tmpdir(), "node-acl-cred-"));
    disposable.push(root);
    const binding = bindingFor(root);
    expect(
      assertNodeCredentialAllowed({
        binding,
        nodeId: "n_saas",
        credentialRefId: "cred_ref_only",
      }).ok,
    ).toBe(true);
    const denied = assertNodeCredentialAllowed({
      binding,
      nodeId: "n_saas",
      credentialRefId: "cred_other",
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.code).toBe("acl_denied");
      expect(denied.reason).toMatch(/n_saas/);
    }
  });

  it("fail-closes credential without RunBinding / permissionSet", () => {
    const noBinding = assertNodeCredentialAllowed({
      binding: undefined,
      nodeId: "n_1",
      credentialRefId: "cred_x",
    });
    expect(noBinding.ok).toBe(false);
    if (!noBinding.ok) expect(noBinding.code).toBe("freeze_missing");
  });

  it("requires HITL for high-risk when freeze.requireHitlForHighRisk", () => {
    const root = mkdtempSync(join(tmpdir(), "node-acl-hitl-"));
    disposable.push(root);
    const binding = bindingFor(root);
    const blocked = assertNodeHighRiskHitl({
      binding,
      nodeId: "n_write",
      risk: "write_high",
      hasLiveHitlApproval: false,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe("hitl_required");

    const allowed = assertNodeHighRiskHitl({
      binding,
      nodeId: "n_write",
      risk: "write_high",
      hasLiveHitlApproval: true,
    });
    expect(allowed.ok).toBe(true);

    expect(
      assertNodeHighRiskHitl({
        binding,
        nodeId: "n_read",
        risk: "read",
        hasLiveHitlApproval: false,
      }).ok,
    ).toBe(true);
  });

  it("enforces frozen budget ceilings", () => {
    const root = mkdtempSync(join(tmpdir(), "node-acl-budget-"));
    disposable.push(root);
    const binding = bindingFor(root);
    expect(
      assertNodeBudgetAllowed({
        binding,
        usage: { rounds: 1, retries: 0, agentCalls: 1, agentCallDepth: 1 },
      }).ok,
    ).toBe(true);
    const over = assertNodeBudgetAllowed({
      binding,
      usage: { rounds: 99, retries: 0, agentCalls: 1, agentCallDepth: 1 },
    });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.code).toBe("budget_exceeded");
  });

  it("invalidates when approval-context digest drifts", () => {
    const root = mkdtempSync(join(tmpdir(), "node-acl-freeze-"));
    disposable.push(root);
    const binding = bindingFor(root);
    const digest = digestRunApprovalContext(binding);
    expect(
      assertRunBindingFreezeCurrent({
        binding,
        expectedApprovalContextDigest: digest,
      }).ok,
    ).toBe(true);
    const drifted = assertRunBindingFreezeCurrent({
      binding: {
        ...binding,
        budget: {
          maxRounds: 99,
          maxRetries: binding.budget!.maxRetries,
          maxAgentCalls: binding.budget!.maxAgentCalls,
          maxAgentCallDepth: binding.budget!.maxAgentCallDepth,
        },
      },
      expectedApprovalContextDigest: digest,
    });
    expect(drifted.ok).toBe(false);
    if (!drifted.ok) expect(drifted.code).toBe("freeze_invalidated");
  });

  it("assertNodeActionAcl combines freeze + credential + high-risk HITL", () => {
    const root = mkdtempSync(join(tmpdir(), "node-acl-combo-"));
    disposable.push(root);
    const binding = bindingFor(root);
    const digest = digestRunApprovalContext(binding);
    expect(
      assertNodeActionAcl({
        binding,
        nodeId: "n_saas",
        credentialRefId: "cred_ref_only",
        risk: "read",
        expectedApprovalContextDigest: digest,
      }).ok,
    ).toBe(true);
    const hitl = assertNodeActionAcl({
      binding,
      nodeId: "n_saas",
      credentialRefId: "cred_ref_only",
      risk: "write_high",
      hasLiveHitlApproval: false,
      expectedApprovalContextDigest: digest,
    });
    expect(hitl.ok).toBe(false);
    if (!hitl.ok) expect(hitl.code).toBe("hitl_required");
  });
});
