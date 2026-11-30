/**
 * Desktop recover/settle surface — LocalApi product path backing the UI.
 * listPendingLoopConnectorOps joins pending ops with catalog impl/live status
 * (honest: contract-tested / unconfigured connectors are not live);
 * settleLoopConnectorOp runs the shared loopback settle path (fail-closed
 * without RunBinding freeze). No live OAuth / account / paid call.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  approveLoopSpec,
  createLoopGraph,
  getLoopGraph,
  upsertLoopGraph,
} from "./loop-graph-service.js";
import { createScriptedTransport } from "./loop-connectors/http-transport.js";
import { ProjectOSLocalApi } from "./project-os-local-api.js";
import type { LoopSpec } from "../contracts/loop-graph.js";

const sampleWorkspaceRoot = resolve("..", "sample-graph-saas");

describe("LocalApi recover/settle surface (desktop UI product path)", () => {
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

  async function openWithLoop(title: string) {
    const sample = mkdtempSync(join(tmpdir(), "loop-settle-ui-"));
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

    let doc = createLoopGraph(workspaceRoot, project.projectId, title);
    const spec: LoopSpec = {
      version: "spec_settle_1",
      graphRevision: 1,
      goal: title,
      acceptance: [],
      retryPolicy: { onFailure: "retry", maxAutoRetries: 1 },
      stopPolicy: { maxRounds: 3 },
      permissions: [],
      openQuestions: [],
      createdAt: "2026-11-10T00:00:00.000Z",
      nodes: [
        {
          id: "n_impl",
          role: "implement",
          type: "agent",
          agentRole: "coder",
          goal: "noop",
          constraints: [],
          inputs: [],
          outputs: [],
          acceptance: [],
        },
      ],
      edges: [],
    };
    doc = approveLoopSpec(workspaceRoot, doc.id, spec);
    return { api, project, workspaceRoot, loopId: doc.id };
  }

  function freezeBinding(
    projectId: string,
    workspaceRoot: string,
    credentialRefIds: string[],
  ): Record<string, unknown> {
    return {
      projectId,
      workspaceRoot,
      specVersion: "spec_settle_1",
      createdAt: "2026-11-10T00:00:00.000Z",
      codeDigest: "abc",
      codeDigestStatus: "complete",
      permissionSet: {
        credentialRefIds,
        requireHitlForHighRisk: true,
      },
    };
  }

  function seedPending(
    workspaceRoot: string,
    loopId: string,
    instanceId: string,
    pending: Record<string, unknown>,
    runBinding?: Record<string, unknown>,
  ) {
    const current = getLoopGraph(workspaceRoot, loopId);
    if (!current) throw new Error("missing loop");
    const inst = {
      id: instanceId,
      specVersion: "spec_settle_1",
      status: "running" as const,
      cursorNodeId: String(pending.nodeId ?? "n_impl"),
      startedAt: "2026-11-10T00:00:00.000Z",
      updatedAt: "2026-11-10T00:00:00.000Z",
      round: 0,
      attemptCounts: {},
      events: [],
      pendingConnectorOp: pending,
      ...(runBinding ? { runBinding } : {}),
    };
    return upsertLoopGraph(workspaceRoot, {
      ...current,
      instances: [...current.instances, inst as never],
    });
  }

  it("lists pending connector ops with honest catalog status (not live)", async () => {
    const { api, project, workspaceRoot, loopId } = await openWithLoop("list");
    seedPending(workspaceRoot, loopId, "inst_slack", {
      nodeId: "n_slack",
      vendorId: "slack",
      capabilityId: "chat_postMessage",
      payload: { channel: "C1", text: "hi" },
      credentialRefId: "cred_slack",
      idempotencyKey: "slack-1",
      queuedAt: "2026-11-10T00:00:00.000Z",
    });

    const ops = await api.listPendingLoopConnectorOps(project.projectId, loopId);
    expect(ops).toHaveLength(1);
    const op = ops[0]!;
    expect(op.vendorId).toBe("slack");
    expect(op.displayName).toBe("Slack");
    expect(op.instanceId).toBe("inst_slack");
    // Honesty invariant: nothing in this build is live_verified.
    expect(op.liveStatus).not.toBe("live_verified");
    expect(["implemented_contract", "partial", "catalog_only", "reuse_existing"]).toContain(
      op.implStatus,
    );
  });

  it("settle is fail-closed without a RunBinding freeze — no transport, pending cleared", async () => {
    const { api, project, workspaceRoot, loopId } = await openWithLoop("blocked");
    // No freeze binding → blocked before any HTTP transport.
    seedPending(workspaceRoot, loopId, "inst_block", {
      nodeId: "n_slack",
      vendorId: "slack",
      capabilityId: "chat_postMessage",
      payload: { channel: "C1", text: "hi" },
      credentialRefId: "cred_slack",
      idempotencyKey: "slack-block",
      queuedAt: "2026-11-10T00:00:00.000Z",
    });

    const summary = await api.settleLoopConnectorOp(
      project.projectId,
      loopId,
      "inst_block",
    );
    expect(summary.ok).toBe(false);
    expect(summary.code).toBe("auth_missing");
    expect(summary.vendorId).toBe("slack");
    expect(summary.pendingRemaining).toBe(0);
    // Op cleared from the loop doc after a known settle outcome.
    const after = await api.listPendingLoopConnectorOps(project.projectId, loopId);
    expect(after).toHaveLength(0);
  });

  it("settle succeeds through the loopback DI transport with a frozen credential", async () => {
    const { api, project, workspaceRoot, loopId } = await openWithLoop("ok");
    const scripted = createScriptedTransport([
      {
        response: {
          status: 200,
          headers: {},
          bodyText: JSON.stringify([{ id: 1 }]),
          durationMs: 1,
        },
      },
    ]);
    api.replaceLoopConnectorTransportForTests(scripted.transport);
    api.replaceLoopConnectorSecretResolverForTests(() => "sb_secret");
    seedPending(
      workspaceRoot,
      loopId,
      "inst_ok",
      {
        nodeId: "n_sb",
        vendorId: "supabase",
        capabilityId: "read_rows",
        payload: {
          projectUrl: "https://example.supabase.co",
          table: "items",
        },
        credentialRefId: "cred_sb",
        idempotencyKey: "sb-ok",
        queuedAt: "2026-11-10T00:00:00.000Z",
      },
      freezeBinding(project.projectId, workspaceRoot, ["cred_sb"]),
    );

    const summary = await api.settleLoopConnectorOp(
      project.projectId,
      loopId,
      "inst_ok",
    );
    expect(summary.ok).toBe(true);
    expect(summary.message).toBe("ok");
    expect(summary.pendingRemaining).toBe(0);
    expect(scripted.requests).toHaveLength(1);
  });
});
