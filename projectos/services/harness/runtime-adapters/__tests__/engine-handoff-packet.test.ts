/**
 * Milestone X6-D — EngineHandoffPacket builder, token cap, secret redaction,
 * and adapter consumer. 100% offline / deterministic.
 */
import { describe, expect, it } from "vitest";

import {
  ENGINE_HANDOFF_DIGEST_MAX_TOKENS,
  buildEngineHandoffPacket,
  capHandoffDigestToTokens,
  codingEngineIdToHandoffTarget,
  consumeEngineHandoffPacket,
  estimateHandoffTokens,
  findLeakedSecretsInHandoff,
  formatEngineHandoffPrompt,
  handoffTargetToCodingEngineId,
  parseEngineHandoffPacket,
  redactHandoffSecrets,
  serializeEngineHandoffPacket,
} from "../engine-handoff-packet.js";

const SECRET_KEY = "sk-live-SUPERSECRETKEYVALUE9999";
const BEARER = "Bearer ya29.a0AfH6SMC_secret_token_value";

describe("estimateHandoffTokens + capHandoffDigestToTokens", () => {
  it("uses the harness chars/4 heuristic", () => {
    expect(estimateHandoffTokens("abcd")).toBe(1);
    expect(estimateHandoffTokens("a".repeat(400))).toBe(100);
  });

  it("caps digests strictly to ≤300 tokens", () => {
    const huge = "failure ".repeat(2_000);
    const capped = capHandoffDigestToTokens(huge, ENGINE_HANDOFF_DIGEST_MAX_TOKENS);
    expect(estimateHandoffTokens(capped)).toBeLessThanOrEqual(
      ENGINE_HANDOFF_DIGEST_MAX_TOKENS,
    );
    expect(capped.endsWith("…")).toBe(true);
  });

  it("leaves short digests untouched", () => {
    expect(capHandoffDigestToTokens("timeout on vitest")).toBe(
      "timeout on vitest",
    );
  });
});

describe("redactHandoffSecrets", () => {
  it("redacts Bearer tokens, api_key assignments, and sk- prefixes", () => {
    const raw = [
      `Authorization: ${BEARER}`,
      `OPENAI_API_KEY=${SECRET_KEY}`,
      `token: ghp_abcdefghijklmnopqrstuvwxyz012345`,
      `plain: ${SECRET_KEY}`,
    ].join("\n");
    const out = redactHandoffSecrets(raw, [SECRET_KEY]);
    expect(out).not.toContain("ya29.a0AfH6SMC_secret_token_value");
    expect(out).not.toContain(SECRET_KEY);
    expect(out).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz012345");
    expect(out).toContain("***REDACTED***");
  });
});

describe("buildEngineHandoffPacket", () => {
  it("builds a serializable packet with required fields and capped digest", () => {
    const digest = [
      `API_KEY=${SECRET_KEY}`,
      "Expected 3 passing tests, got 1.",
      "stack: ".padEnd(2_000, "x"),
    ].join("\n");

    const packet = buildEngineHandoffPacket({
      workspaceDir: "/tmp/wt-handoff",
      branchOrRef: "cursor/x6d-demo",
      taskPrompt: "Fix the flaky mutex test without touching package.json",
      protectedPaths: ["package.json", "tsconfig.json"],
      gitDiffStat: " src/mutex.ts | 12 +++++---",
      changedPaths: ["src/mutex.ts"],
      failingTestCommand: "npx vitest run src/mutex.test.ts",
      lastFailureDigest: digest,
      targetEngine: "claude-code",
      knownSecrets: [SECRET_KEY],
      nowMs: 1_700_000_000_000,
    });

    expect(packet.schemaVersion).toBe(1);
    expect(packet.workspaceDir).toBe("/tmp/wt-handoff");
    expect(packet.branchOrRef).toBe("cursor/x6d-demo");
    expect(packet.protectedPaths).toEqual(["package.json", "tsconfig.json"]);
    expect(packet.changedPaths).toEqual(["src/mutex.ts"]);
    expect(packet.failingTestCommand).toContain("vitest");
    expect(packet.targetEngine).toBe("claude-code");
    expect(packet.createdAtMs).toBe(1_700_000_000_000);
    expect(estimateHandoffTokens(packet.lastFailureDigest)).toBeLessThanOrEqual(
      300,
    );
    expect(packet.lastFailureDigest).not.toContain(SECRET_KEY);
    expect(findLeakedSecretsInHandoff(packet)).toEqual([]);

    const json = serializeEngineHandoffPacket(packet);
    expect(json).not.toContain(SECRET_KEY);
    const roundTrip = parseEngineHandoffPacket(json);
    expect(roundTrip?.taskPrompt).toContain("mutex");
    expect(roundTrip?.targetEngine).toBe("claude-code");
  });

  it("rejects empty workspaceDir / taskPrompt", () => {
    expect(() =>
      buildEngineHandoffPacket({
        workspaceDir: "  ",
        taskPrompt: "x",
        targetEngine: "acp",
      }),
    ).toThrow(/workspaceDir/);
    expect(() =>
      buildEngineHandoffPacket({
        workspaceDir: "/tmp/x",
        taskPrompt: "",
        targetEngine: "codex-cli",
      }),
    ).toThrow(/taskPrompt/);
  });
});

describe("consumeEngineHandoffPacket (adapter consumer)", () => {
  it("produces a CodingRuntimeRunInput for Claude Code / Codex / ACP", () => {
    const packet = buildEngineHandoffPacket({
      workspaceDir: "/repo/worktrees/escalated",
      branchOrRef: "agent",
      taskPrompt: "Unstick the repair loop and land the fix",
      protectedPaths: ["package-lock.json"],
      gitDiffStat: " 1 file changed, 3 insertions(+)",
      changedPaths: ["services/foo.ts"],
      failingTestCommand: "npm test",
      lastFailureDigest: "AssertionError: expected true",
      targetEngine: "codex-cli",
      nowMs: 42,
    });

    const consumed = consumeEngineHandoffPacket(packet, {
      sessionId: "sess_1",
      timeoutMs: 60_000,
    });

    expect(consumed.engineId).toBe("codex");
    expect(handoffTargetToCodingEngineId("codex-cli")).toBe("codex");
    expect(codingEngineIdToHandoffTarget("codex")).toBe("codex-cli");
    expect(consumed.runInput.worktree.cwd).toBe("/repo/worktrees/escalated");
    expect(consumed.runInput.worktree.branch).toBe("agent");
    expect(consumed.runInput.worktree.isolated).toBe(true);
    expect(consumed.runInput.sessionId).toBe("sess_1");
    expect(consumed.runInput.timeoutMs).toBe(60_000);
    expect(consumed.runInput.prompt).toContain("[engine-handoff-packet]");
    expect(consumed.runInput.prompt).toContain("target: codex-cli");
    expect(consumed.runInput.prompt).toContain("Unstick the repair loop");
    expect(consumed.promptPrefix).toBe(formatEngineHandoffPrompt(packet));
  });

  it("never leaks secrets through the consumer prompt", () => {
    const packet = buildEngineHandoffPacket({
      workspaceDir: "/tmp/ws",
      taskPrompt: `Continue; prior auth was ${BEARER}`,
      lastFailureDigest: `curl failed Authorization: ${BEARER}`,
      targetEngine: "acp",
      knownSecrets: ["ya29.a0AfH6SMC_secret_token_value"],
    });
    const consumed = consumeEngineHandoffPacket(packet);
    expect(consumed.runInput.prompt).not.toContain(
      "ya29.a0AfH6SMC_secret_token_value",
    );
    expect(findLeakedSecretsInHandoff(consumed.runInput.prompt)).toEqual([]);
    expect(consumed.engineId).toBe("acp");
  });
});
