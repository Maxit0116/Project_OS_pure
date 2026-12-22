/**
 * LocalApi gmailIncrementalSync wiring — scripted transport, no live Google.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createScriptedTransport } from "./http-transport.js";
import { ProjectOSLocalApi } from "../project-os-local-api.js";
import { GMAIL_SYNC_STATE_RELATIVE_PATH } from "./gmail-incremental-sync.js";

// Vitest cwd is projectos/ — sample lives at repo root sibling.
const sampleWorkspaceRoot = resolve("..", "sample-graph-saas");

describe("LocalApi gmailIncrementalSync wiring", () => {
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

  async function openApi() {
    const sample = mkdtempSync(join(tmpdir(), "loop-gmail-api-"));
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
    return { api, project, workspaceRoot };
  }

  it("invokes incremental sync via LocalApi and persists cursor (scripted)", async () => {
    const { api, project, workspaceRoot } = await openApi();
    const scripted = createScriptedTransport([
      {
        response: {
          status: 200,
          headers: {},
          bodyText: JSON.stringify({
            historyId: "42",
            history: [
              { id: "h1", messagesAdded: [{ message: { id: "m_a" } }] },
            ],
          }),
          durationMs: 1,
        },
      },
    ]);
    api.replaceLoopConnectorTransportForTests(scripted.transport);
    api.replaceLoopConnectorSecretResolverForTests(() => "ya29.test-token");

    const result = await api.gmailIncrementalSync(project.projectId, {
      credentialRefId: "cred_gmail_local",
      idempotencyKey: "local-api-inc-1",
      startHistoryId: "10",
      dedup: { seenIds: [], cursor: "10" },
    });

    expect(result.ok).toBe(true);
    expect(result.mode).toBe("history");
    expect(result.novelMessageIds).toEqual(["m_a"]);
    expect(result.persisted?.cursor).toBe("42");
    expect(result.onlineOnly).toBe(true);

    const disk = JSON.parse(
      readFileSync(join(workspaceRoot, GMAIL_SYNC_STATE_RELATIVE_PATH), "utf8"),
    ) as {
      byCredential: Record<string, { cursor?: string; seenIds: string[] }>;
    };
    expect(disk.byCredential.cred_gmail_local?.cursor).toBe("42");
    expect(disk.byCredential.cred_gmail_local?.seenIds).toContain("m_a");
  });

  it("resync_required path updates state without live credentials", async () => {
    const { api, project } = await openApi();
    const scripted = createScriptedTransport([
      {
        response: {
          status: 404,
          headers: {},
          bodyText: JSON.stringify({ error: { message: "expired" } }),
          durationMs: 1,
        },
      },
      {
        response: {
          status: 200,
          headers: {},
          bodyText: JSON.stringify({
            messages: [{ id: "m1" }, { id: "m2" }],
          }),
          durationMs: 1,
        },
      },
    ]);
    api.replaceLoopConnectorTransportForTests(scripted.transport);

    const result = await api.gmailIncrementalSync(project.projectId, {
      credentialRefId: "cred_gmail_resync",
      idempotencyKey: "local-api-resync",
      startHistoryId: "stale",
      accessToken: "ya29.fake",
      dedup: { seenIds: ["m1"], cursor: "stale" },
    });

    expect(result.ok).toBe(true);
    expect(result.mode).toBe("full_resync");
    expect(result.novelMessageIds).toEqual(["m2"]);
  });
});
