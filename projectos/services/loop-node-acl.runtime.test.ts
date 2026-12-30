/**
 * Node ACL wired into real Loops start / execute / settle paths —
 * budget overrun, stale freeze digest, unauthorized credential.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { LoopSpec } from "../contracts/loop-graph.js";
import { createScriptedTransport } from "./loop-connectors/http-transport.js";
import {
  approveLoopSpec,
  createLoopGraph,
  getLoopGraph,
  upsertLoopGraph,
} from "./loop-graph-service.js";
import { digestRunApprovalContext } from "./loop-run-binding.js";
import { startLoopInstance, stepLoopInstance } from "./loop-runtime-service.js";
import { ProjectOSLocalApi } from "./project-os-local-api.js";

const sampleWorkspaceRoot = resolve("..", "sample-graph-saas");

describe("node ACL on real runtime paths", () => {
  const roots: string[] = [];
  const prevAllow = process.env.PROJECTOS_ALLOW_LOOP_EXECUTION_LOOPBACK;

  beforeEach(() => {
    process.env.PROJECTOS_ALLOW_LOOP_EXECUTION_LOOPBACK = "1";
  });

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
    if (prevAllow === undefined) {
      delete process.env.PROJECTOS_ALLOW_LOOP_EXECUTION_LOOPBACK;
    } else {
      process.env.PROJECTOS_ALLOW_LOOP_EXECUTION_LOOPBACK = prevAllow;
    }
  });

  it("startLoopInstance rejects RunBinding without frozen budget", () => {
    const root = mkdtempSync(join(tmpdir(), "loop-acl-budget-start-"));
    roots.push(root);
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src/a.ts"), "export const a = 1\n");

    let doc = createLoopGraph(root, "proj", "Budget start");
    const spec: LoopSpec = {
      version: "spec_budget_1",
      graphRevision: 1,
      goal: "budget",
      acceptance: [],
      retryPolicy: { onFailure: "retry", maxAutoRetries: 1 },
      stopPolicy: { maxRounds: 2 },
      permissions: [],
      openQuestions: [],
      createdAt: "2026-11-10T00:00:00.000Z",
      nodes: [
        {
          id: "n1",
          role: "implement",
          type: "agent",
          agentRole: "coder",
          goal: "work",
          constraints: [],
          inputs: [],
          outputs: [],
          acceptance: [],
        },
      ],
      edges: [],
    };
    doc = approveLoopSpec(root, doc.id, spec);

    // Pass an explicit incomplete RunBinding (no projectId → skip production
    // preflight gate) so assertNodeBudgetAllowed fail-closes at start.
    expect(() =>
      startLoopInstance(root, doc.id, {
        runBinding: {
          projectId: "proj",
          workspaceRoot: root,
          specVersion: spec.version,
          createdAt: "2026-11-10T00:00:00.000Z",
          permissionSet: {
            credentialRefIds: [],
            requireHitlForHighRisk: true,
          },
          // budget intentionally missing → freeze_missing
        },
      }),
    ).toThrow(/budget_exceeded|freeze_missing|budget was not frozen/);
  });

  it("settle denies stale freeze digest and unauthorized credential", async () => {
    const sample = mkdtempSync(join(tmpdir(), "loop-acl-settle-runtime-"));
    roots.push(sample);
    cpSync(sampleWorkspaceRoot, sample, { recursive: true });
    mkdirSync(join(sample, "src"), { recursive: true });
    writeFileSync(join(sample, "src/a.ts"), "export const a = 1\n");

    const api = new ProjectOSLocalApi({ sampleWorkspaceRoot: sample });
    const project = await api.openSampleWorkspace();
    const workspaceRoot = (
      api as unknown as {
        requireLoadedWorkspace: (id: string) => { workspaceRoot: string };
      }
    ).requireLoadedWorkspace(project.projectId).workspaceRoot;

    let doc = createLoopGraph(workspaceRoot, project.projectId, "ACL settle runtime");
    const spec: LoopSpec = {
      version: "spec_acl_rt_1",
      graphRevision: 1,
      goal: "ACL settle",
      acceptance: [],
      retryPolicy: { onFailure: "retry", maxAutoRetries: 1 },
      stopPolicy: { maxRounds: 3 },
      permissions: [],
      openQuestions: [],
      createdAt: "2026-11-10T00:00:00.000Z",
      nodes: [
        {
          id: "n_gmail",
          role: "implement",
          type: "action",
          actionIntegration: "gmail",
          actionOperation: "messages_search",
          goal: "search",
          constraints: [],
          inputs: [],
          outputs: [],
          acceptance: [],
        },
      ],
      edges: [],
    };
    doc = approveLoopSpec(workspaceRoot, doc.id, spec);

    const binding = {
      projectId: project.projectId,
      workspaceRoot,
      specVersion: "spec_acl_rt_1",
      createdAt: "2026-11-10T00:00:00.000Z",
      permissionSet: {
        credentialRefIds: ["cred_allowed"],
        requireHitlForHighRisk: true,
      },
      budget: {
        maxRounds: 3,
        maxRetries: 1,
        maxAgentCalls: 4,
        maxAgentCallDepth: 2,
      },
    };
    const digest = digestRunApprovalContext(binding);

    api.replaceLoopConnectorTransportForTests(
      createScriptedTransport([]).transport,
    );
    api.replaceLoopConnectorSecretResolverForTests(() => "tok");

    // Unauthorized credential
    upsertLoopGraph(workspaceRoot, {
      ...doc,
      instances: [
        {
          id: "inst_acl_cred",
          specVersion: "spec_acl_rt_1",
          status: "running",
          cursorNodeId: "n_gmail",
          startedAt: "2026-11-10T00:00:00.000Z",
          updatedAt: "2026-11-10T00:00:00.000Z",
          round: 0,
          attemptCounts: {},
          events: [],
          runBinding: binding,
          pendingConnectorOp: {
            nodeId: "n_gmail",
            vendorId: "gmail",
            capabilityId: "messages_search",
            payload: { q: "test" },
            credentialRefId: "cred_other",
            idempotencyKey: "inst_acl_cred:n_gmail:gmail:messages_search:x",
            queuedAt: "2026-11-10T00:00:00.000Z",
            dispatchState: "queued",
          },
        } as never,
      ],
    });

    const deniedCred = await api.settlePendingConnectorOp(
      project.projectId,
      doc.id,
      "inst_acl_cred",
    );
    expect(deniedCred.result.ok).toBe(false);
    if (!deniedCred.result.ok) {
      expect(deniedCred.result.message).toMatch(/acl_denied|n_gmail|cred_other/);
    }

    // Stale freeze digest (budget drifted after approval)
    const driftedBinding = {
      ...binding,
      budget: {
        ...binding.budget,
        maxRounds: 99,
      },
    };
    upsertLoopGraph(workspaceRoot, {
      ...getLoopGraph(workspaceRoot, doc.id)!,
      instances: [
        {
          id: "inst_acl_freeze",
          specVersion: "spec_acl_rt_1",
          status: "running",
          cursorNodeId: "n_gmail",
          startedAt: "2026-11-10T00:00:00.000Z",
          updatedAt: "2026-11-10T00:00:00.000Z",
          round: 0,
          attemptCounts: {},
          events: [],
          runBinding: driftedBinding,
          pendingApprovalBinding: {
            decisionArtifactId: "art_decision_1",
            instanceId: "inst_acl_freeze",
            nodeId: "n_gmail",
            decisionNodeId: "n_gmail",
            artifactIds: ["art_decision_1"],
            engineeringBaseline: "eng_1",
            operationDigest: "op_1",
            runApprovalContextDigest: digest,
            approvedAt: "2026-11-10T00:00:00.000Z",
          },
          pendingConnectorOp: {
            nodeId: "n_gmail",
            vendorId: "gmail",
            capabilityId: "messages_search",
            payload: { q: "test" },
            credentialRefId: "cred_allowed",
            idempotencyKey: "inst_acl_freeze:n_gmail:gmail:messages_search:x",
            queuedAt: "2026-11-10T00:00:00.000Z",
            dispatchState: "queued",
          },
        } as never,
      ],
    });

    const deniedFreeze = await api.settlePendingConnectorOp(
      project.projectId,
      doc.id,
      "inst_acl_freeze",
    );
    expect(deniedFreeze.result.ok).toBe(false);
    if (!deniedFreeze.result.ok) {
      expect(deniedFreeze.result.message).toMatch(/freeze_invalidated|drift/);
      expect(deniedFreeze.result.code).toBe("approval_drift");
    }
  });

  it("stepLoopInstance fails closed when frozen budget is already exceeded", () => {
    const root = mkdtempSync(join(tmpdir(), "loop-acl-budget-step-"));
    roots.push(root);
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src/a.ts"), "export const a = 1\n");

    let doc = createLoopGraph(root, "proj", "Budget step");
    const spec: LoopSpec = {
      version: "spec_budget_step",
      graphRevision: 1,
      goal: "budget step",
      acceptance: [],
      retryPolicy: { onFailure: "retry", maxAutoRetries: 1 },
      stopPolicy: { maxRounds: 10 },
      permissions: [],
      openQuestions: [],
      createdAt: "2026-11-10T00:00:00.000Z",
      nodes: [
        {
          id: "n_gmail",
          role: "implement",
          type: "action",
          actionIntegration: "gmail",
          actionOperation: "messages_search",
          goal: "search",
          constraints: [],
          inputs: [],
          outputs: [],
          acceptance: [],
        },
      ],
      edges: [],
    };
    doc = approveLoopSpec(root, doc.id, spec);
    doc = upsertLoopGraph(root, {
      ...doc,
      instances: [
        {
          id: "inst_over",
          specVersion: "spec_budget_step",
          status: "running",
          cursorNodeId: "n_gmail",
          startedAt: "2026-11-10T00:00:00.000Z",
          updatedAt: "2026-11-10T00:00:00.000Z",
          round: 9,
          attemptCounts: {},
          events: [],
          budgetUsage: { tokens: 0, wallClockMs: 0, retries: 0, agentCalls: 0 },
          runBinding: {
            projectId: "proj",
            workspaceRoot: root,
            specVersion: "spec_budget_step",
            createdAt: "2026-11-10T00:00:00.000Z",
            permissionSet: {
              credentialRefIds: ["cred_ok"],
              requireHitlForHighRisk: true,
            },
            budget: {
              maxRounds: 2,
              maxRetries: 1,
              maxAgentCalls: 4,
              maxAgentCallDepth: 2,
            },
          },
          pendingActionPayload: {
            credentialRefId: "cred_ok",
            q: "x",
          },
        } as never,
      ],
    });

    const stepped = stepLoopInstance(doc, "inst_over");
    const inst = stepped.instances.find((i) => i.id === "inst_over");
    expect(inst?.status).toBe("error");
    expect(inst?.errorMessage).toMatch(/budget_exceeded/);
  });
});
