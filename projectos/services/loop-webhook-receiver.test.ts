/**
 * Localhost signed webhook receiver — verify / size / dedupe into offline queue.
 * No live external push; binds 127.0.0.1 only.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { listQueuedOfflineLoopEvents } from "./loop-event-offline-queue.js";
import {
  ingestSignedLoopWebhookEvent,
  signLoopWebhookBody,
  startLoopWebhookReceiver,
  triggerLoopConnectorPoll,
  verifyLoopWebhookSignature,
} from "./loop-webhook-receiver.js";

describe("loop-webhook-receiver", () => {
  const roots: string[] = [];

  afterEach(async () => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function tmpRoot(): string {
    const root = mkdtempSync(join(tmpdir(), "loop-wh-"));
    roots.push(root);
    return root;
  }

  it("accepts valid HMAC signature and rejects invalid", () => {
    const secret = "test-secret-wave4b";
    const rawBody = JSON.stringify({
      loopId: "loop_1",
      eventId: "ev_1",
      eventType: "verification.failed",
    });
    const good = signLoopWebhookBody(rawBody, secret);
    expect(
      verifyLoopWebhookSignature({
        rawBody,
        signatureHeader: `sha256=${good}`,
        signingSecret: secret,
      }).ok,
    ).toBe(true);
    expect(
      verifyLoopWebhookSignature({
        rawBody,
        signatureHeader: "sha256=deadbeef",
        signingSecret: secret,
      }),
    ).toEqual({ ok: false, reason: "signature_invalid" });
  });

  it("rejects oversized payloads and dedupes idempotency keys", () => {
    const root = tmpRoot();
    const secret = "s";
    const rawBody = JSON.stringify({
      loopId: "loop_1",
      eventId: "ev_big",
      eventType: "manual_command",
      payload: { x: 1 },
    });
    const sig = signLoopWebhookBody(rawBody, secret);

    const oversized = ingestSignedLoopWebhookEvent({
      workspaceRoot: root,
      signingSecret: secret,
      rawBody: "x".repeat(300_000),
      signatureHeader: sig,
      maxBodyBytes: 1024,
    });
    expect(oversized.status).toBe(413);
    if (oversized.status !== 413) return;
    expect(oversized.code).toBe("payload_too_large");

    const first = ingestSignedLoopWebhookEvent({
      workspaceRoot: root,
      signingSecret: secret,
      rawBody,
      signatureHeader: sig,
      idempotencyKey: "idem-1",
    });
    expect(first.status).toBe(202);
    if (first.status !== 202) return;
    expect(first.outcome).toBe("queued");

    const dup = ingestSignedLoopWebhookEvent({
      workspaceRoot: root,
      signingSecret: secret,
      rawBody,
      signatureHeader: sig,
      idempotencyKey: "idem-1",
    });
    expect(dup.status).toBe(202);
    if (dup.status !== 202) return;
    expect(dup.outcome).toBe("dropped_duplicate");
    expect(listQueuedOfflineLoopEvents(root)).toHaveLength(1);
  });

  it("binds 127.0.0.1 only and accepts a signed HTTP POST", async () => {
    const root = tmpRoot();
    const secret = "http-secret";
    const handle = await startLoopWebhookReceiver({
      workspaceRoot: root,
      signingSecret: secret,
      port: 0,
      defaultLoopId: "loop_http",
    });
    expect(handle.host).toBe("127.0.0.1");
    expect(handle.url.startsWith("http://127.0.0.1:")).toBe(true);

    const rawBody = JSON.stringify({
      eventId: "ev_http_1",
      eventType: "harness_error_captured",
      payload: { code: "flake" },
    });
    const sig = signLoopWebhookBody(rawBody, secret);
    const res = await fetch(handle.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-projectos-signature": sig,
        "x-projectos-idempotency-key": "http-idem-1",
      },
      body: rawBody,
    });
    expect(res.status).toBe(202);
    const json = (await res.json()) as { outcome: string };
    expect(json.outcome).toBe("queued");

    const bad = await fetch(handle.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-projectos-signature": "sha256=00",
      },
      body: rawBody,
    });
    expect(bad.status).toBe(401);

    await handle.stop();
  });

  it("polling trigger enqueues connector.poll.* into offline queue", () => {
    const root = tmpRoot();
    const first = triggerLoopConnectorPoll({
      workspaceRoot: root,
      loopId: "loop_1",
      connectorId: "gmail",
      pollId: "poll-1",
    });
    expect(first.outcome).toBe("queued");
    expect(first.entry.eventType).toBe("connector.poll.gmail");
    const dup = triggerLoopConnectorPoll({
      workspaceRoot: root,
      loopId: "loop_1",
      connectorId: "gmail",
      pollId: "poll-1",
    });
    expect(dup.outcome).toBe("dropped_duplicate");
  });
});
