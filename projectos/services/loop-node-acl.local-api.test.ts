/**
 * LocalApi settle path honors node-level ACL (credential freeze) — loopback only.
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
import { ProjectOSLocalApi } from "./project-os-local-api.js";

const sampleWorkspaceRoot = resolve("..", "sample-graph-saas");

describe("LocalApi node ACL on connector settle", () => {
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

  it("settle denies credential not in frozen permissionSet (node ACL)", async () => {
    const sample = mkdtempSync(join(tmpdir(), "loop-node-acl-api-"));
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

    let doc = createLoopGraph(workspaceRoot, project.projectId, "ACL settle");
    const spec: LoopSpec = {
      version: "spec_acl_settle_1",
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

    const scripted = createScriptedTransport([]);
    api.replaceLoopConnectorTransportForTests(scripted.transport);
    api.replaceLoopConnectorSecretResolverForTests(() => "tok");

    upsertLoopGraph(workspaceRoot, {
      ...doc,
      instances: [
        {
          id: "inst_acl_1",
          specVersion: "spec_acl_settle_1",
          status: "running",
          cursorNodeId: "n_gmail",
          startedAt: "2026-11-10T00:00:00.000Z",
          updatedAt: "2026-11-10T00:00:00.000Z",
          round: 0,
          attemptCounts: {},
          events: [],
          runBinding: {
            projectId: project.projectId,
            workspaceRoot,
            specVersion: "spec_acl_settle_1",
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
          },
          pendingConnectorOp: {
            nodeId: "n_gmail",
            vendorId: "gmail",
            capabilityId: "messages_search",
            payload: { q: "test" },
            credentialRefId: "cred_other",
            idempotencyKey: "inst_acl_1:n_gmail:gmail:messages_search:x",
            queuedAt: "2026-11-10T00:00:00.000Z",
            dispatchState: "queued",
          },
        } as never,
      ],
    });

    const settled = await api.settlePendingConnectorOp(
      project.projectId,
      doc.id,
      "inst_acl_1",
    );
    expect(settled.result.ok).toBe(false);
    if (!settled.result.ok) {
      expect(settled.result.code).toBe("auth_missing");
      expect(settled.result.message).toMatch(/n_gmail/);
      expect(settled.result.message).toMatch(
        /not in frozen permissionSet|cred_other/,
      );
    }
    expect(scripted.requests).toHaveLength(0);
    const after = getLoopGraph(workspaceRoot, doc.id);
    const inst = after?.instances.find((i) => i.id === "inst_acl_1");
    expect(inst?.pendingConnectorOp).toBeUndefined();
  });
});
