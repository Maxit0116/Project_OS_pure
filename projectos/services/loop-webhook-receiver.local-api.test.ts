/**
 * LocalApi start/stop localhost webhook receiver + poll trigger.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ProjectOSLocalApi } from "./project-os-local-api.js";
import { signLoopWebhookBody } from "./loop-webhook-receiver.js";

const sampleWorkspaceRoot = resolve("..", "sample-graph-saas");

describe("LocalApi loop webhook receiver", () => {
  const roots: string[] = [];
  const apis: ProjectOSLocalApi[] = [];
  const prevAllow = process.env.PROJECTOS_ALLOW_LOOP_EXECUTION_LOOPBACK;

  beforeEach(() => {
    process.env.PROJECTOS_ALLOW_LOOP_EXECUTION_LOOPBACK = "1";
  });

  afterEach(async () => {
    for (const api of apis.splice(0)) {
      // Best-effort stop any receivers left running.
      try {
        const project = await api.openSampleWorkspace();
        await api.stopLoopWebhookReceiver(project.projectId);
      } catch {
        /* ignore */
      }
    }
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
    if (prevAllow === undefined) {
      delete process.env.PROJECTOS_ALLOW_LOOP_EXECUTION_LOOPBACK;
    } else {
      process.env.PROJECTOS_ALLOW_LOOP_EXECUTION_LOOPBACK = prevAllow;
    }
  });

  async function open() {
    const sample = mkdtempSync(join(tmpdir(), "loop-wh-api-"));
    roots.push(sample);
    cpSync(sampleWorkspaceRoot, sample, { recursive: true });
    mkdirSync(join(sample, "src"), { recursive: true });
    writeFileSync(join(sample, "src/a.ts"), "export const a = 1\n");
    const api = new ProjectOSLocalApi({ sampleWorkspaceRoot: sample });
    apis.push(api);
    const project = await api.openSampleWorkspace();
    return { api, project };
  }

  it("starts 127.0.0.1 receiver, accepts signed POST, stops cleanly", async () => {
    const { api, project } = await open();
    const secret = "local-api-wh-secret";
    const started = await api.startLoopWebhookReceiver(project.projectId, {
      signingSecret: secret,
      port: 0,
      defaultLoopId: "loop_local",
    });
    expect(started.host).toBe("127.0.0.1");
    expect(started.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/loops\/webhook$/);

    const rawBody = JSON.stringify({
      eventId: "ev_local_1",
      eventType: "manual_command",
    });
    const res = await fetch(started.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-projectos-signature": signLoopWebhookBody(rawBody, secret),
      },
      body: rawBody,
    });
    expect(res.status).toBe(202);

    const poll = await api.triggerLoopConnectorPoll(project.projectId, {
      loopId: "loop_local",
      connectorId: "gmail",
      pollId: "tick-1",
    });
    expect(poll.outcome).toBe("queued");

    const stopped = await api.stopLoopWebhookReceiver(project.projectId);
    expect(stopped.stopped).toBe(true);
  });
});
