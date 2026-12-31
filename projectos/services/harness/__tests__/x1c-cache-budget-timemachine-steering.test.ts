/**
 * Milestone X1-C — Prompt-cache prefix stability, soft/hard budget circuit,
 * git checkpoint time-machine, and live steering queue.
 */

import { execSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  PromptCacheMonitor,
  TaskBudgetController,
  buildCacheStableMessages,
  canonicalizeToolSchemas,
  createPromptCacheMonitor,
  createTaskBudgetController,
  findVolatilePrefixMarkers,
  hashPrefixText,
  stableStringify,
} from "../prompt-cache-and-budget.js";
import {
  LiveSteeringQueue,
  TurnCheckpointManager,
  createLiveSteeringQueue,
  createTurnCheckpointManager,
  formatSteeringDirective,
} from "../turn-checkpoint-steering.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempRoot(prefix = "pos-x1c-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function initGitRepo(root: string): void {
  execSync("git init", { cwd: root, stdio: "ignore" });
  execSync("git config user.email 'x1c@test.local'", {
    cwd: root,
    stdio: "ignore",
  });
  execSync("git config user.name 'x1c'", { cwd: root, stdio: "ignore" });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "app.ts"), "export const a = 0;\n", "utf8");
  writeFileSync(join(root, "README.md"), "# demo\n", "utf8");
  execSync("git add -A && git commit -m init", { cwd: root, stdio: "ignore" });
}

function gitOut(root: string, args: string): string {
  return execSync(`git ${args}`, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

const TOOL_SCHEMAS = [
  {
    type: "function",
    function: {
      name: "bash",
      description: "Run a shell command",
      parameters: {
        type: "object",
        properties: { command: { type: "string" } },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a file",
      parameters: {
        type: "object",
        properties: { path: { type: "string" } },
        required: ["path"],
      },
    },
  },
];

// ---------------------------------------------------------------------------
// Prefix stability
// ---------------------------------------------------------------------------

describe("X1-C prompt-cache prefix stability", () => {
  it("canonicalizes tool schema key ordering", () => {
    const shuffled = [
      {
        type: "function",
        function: {
          name: "read_file",
          parameters: {
            required: ["path"],
            type: "object",
            properties: { path: { type: "string" } },
          },
          description: "Read a file",
        },
      },
      {
        type: "function",
        function: {
          name: "bash",
          description: "Run a shell command",
          parameters: {
            type: "object",
            required: ["command"],
            properties: { command: { type: "string" } },
          },
        },
      },
    ];
    const a = stableStringify(canonicalizeToolSchemas(shuffled));
    const b = stableStringify(canonicalizeToolSchemas(TOOL_SCHEMAS));
    expect(a).toBe(b);
    expect(a.indexOf("bash")).toBeLessThan(a.indexOf("read_file"));
  });

  it("keeps prefixHash invariant across 10 turns with changing dynamic context", () => {
    const monitor = createPromptCacheMonitor();
    const hashes: string[] = [];

    for (let turn = 1; turn <= 10; turn += 1) {
      const built = buildCacheStableMessages({
        staticSystemPrompt: "You are the Project OS coding agent.",
        toolSchemas: TOOL_SCHEMAS,
        repoRulesBlock: "## Rules\n- Prefer tools over speculation.",
        conversationHistory: [
          { role: "user", content: "Fix the bug" },
          { role: "assistant", content: `Working on turn ${turn}` },
        ],
        dynamicTurnContext: {
          currentTimestamp: new Date(2026, 0, turn, 12, 0, 0).toISOString(),
          recalledMemories: `memory-${turn}`,
          diagnostics: `diag line ${turn}`,
          latestErrors: turn % 2 === 0 ? `Error at turn ${turn}` : undefined,
        },
      });

      hashes.push(built.prefixHash);
      const snap = monitor.recordTurn({
        turn,
        prefixHash: built.prefixHash,
        prefixText: built.prefixText,
      });
      expect(snap.prefixStable).toBe(true);
      expect(snap.volatileFindings).toEqual([]);

      // Dynamic content is only in the trailing message.
      const trailing = built.messages[built.dynamicMessageIndex];
      expect(trailing?.role).toBe("user");
      expect(trailing?.content).toContain("<dynamic_turn_context>");
      expect(trailing?.content).toContain(`memory-${turn}`);
      expect(built.prefixText).not.toContain(`memory-${turn}`);
      expect(built.prefixText).not.toContain("2026-");
    }

    expect(new Set(hashes).size).toBe(1);
    const summary = monitor.summary();
    expect(summary.turns).toBe(10);
    expect(summary.prefixDriftCount).toBe(0);
    expect(summary.uniquePrefixHashes).toBe(1);
    expect(summary.estimatedCacheHitRate).toBe(1);
    expect(summary.volatileInjectionCount).toBe(0);
  });

  it("detects prefix drift and volatile ISO/UUID injection into the static prefix", () => {
    const monitor = new PromptCacheMonitor();
    const clean = buildCacheStableMessages({
      staticSystemPrompt: "Stable system.",
      toolSchemas: TOOL_SCHEMAS,
      repoRulesBlock: "rules",
      conversationHistory: [],
      dynamicTurnContext: { currentTimestamp: "2026-03-15T10:00:00.000Z" },
    });
    monitor.recordTurn({
      turn: 1,
      prefixHash: clean.prefixHash,
      prefixText: clean.prefixText,
    });

    const leakedTs = "2026-03-15T10:00:00.000Z";
    const leakedUuid = "550e8400-e29b-41d4-a716-446655440000";
    const dirty = buildCacheStableMessages({
      staticSystemPrompt: `Stable system. generatedAt=${leakedTs} id=${leakedUuid}`,
      toolSchemas: TOOL_SCHEMAS,
      repoRulesBlock: "rules",
      conversationHistory: [],
      dynamicTurnContext: { currentTimestamp: "2026-03-15T10:00:01.000Z" },
    });

    expect(dirty.prefixHash).not.toBe(clean.prefixHash);
    const findings = findVolatilePrefixMarkers(dirty.prefixText);
    expect(findings.some((f) => f.includes("iso_timestamp"))).toBe(true);
    expect(findings.some((f) => f.includes("uuid"))).toBe(true);

    const snap = monitor.recordTurn({
      turn: 2,
      prefixHash: dirty.prefixHash,
      prefixText: dirty.prefixText,
    });
    expect(snap.prefixStable).toBe(false);
    expect(snap.volatileFindings.length).toBeGreaterThan(0);

    const summary = monitor.summary();
    expect(summary.prefixDriftCount).toBe(1);
    expect(summary.estimatedCacheHitRate).toBe(0);
    expect(summary.volatileInjectionCount).toBe(1);
    expect(summary.uniquePrefixHashes).toBe(2);
  });

  it("hashPrefixText is sha256 hex", () => {
    const h = hashPrefixText("hello");
    expect(h).toMatch(/^[a-f0-9]{64}$/);
    expect(h).toBe(hashPrefixText("hello"));
    expect(h).not.toBe(hashPrefixText("hello!"));
  });
});

// ---------------------------------------------------------------------------
// Budget circuit
// ---------------------------------------------------------------------------

describe("X1-C TaskBudgetController soft/hard circuit", () => {
  it("transitions continue → compact_and_downgrade → pause_for_approval", () => {
    const budget = createTaskBudgetController({
      softTokenLimit: 1_000,
      hardTokenLimit: 2_000,
      softCostUsd: 1.0,
      hardCostUsd: 2.0,
      pricing: {
        inputPerMillion: 10,
        outputPerMillion: 10,
        cachedInputPerMillion: 1,
      },
    });

    // Under soft: continue
    let d = budget.record({
      inputTokens: 400,
      cachedInputTokens: 100,
      outputTokens: 50,
    });
    expect(d.action).toBe("continue");
    expect(d.crossedSoft).toBe(false);
    expect(d.crossedHard).toBe(false);
    expect(d.shouldSaveCheckpoint).toBe(false);

    // Cross soft token limit (400+50 + 500+50 = 1000 exactly → soft)
    d = budget.record({
      inputTokens: 500,
      cachedInputTokens: 200,
      outputTokens: 50,
    });
    // totals: input 900, output 100, totalTokens 1000
    expect(d.totals.totalTokens).toBe(1_000);
    expect(d.action).toBe("compact_and_downgrade");
    expect(d.crossedSoft).toBe(true);
    expect(d.crossedHard).toBe(false);
    expect(d.suggestedModelTier).toBe("fast");
    expect(d.shouldSaveCheckpoint).toBe(false);
    expect(budget.hasTriggeredSoft()).toBe(true);

    // Cross hard token limit
    d = budget.record({
      inputTokens: 900,
      outputTokens: 100,
    });
    // totals: input 1800, output 200, totalTokens 2000
    expect(d.totals.totalTokens).toBe(2_000);
    expect(d.action).toBe("pause_for_approval");
    expect(d.crossedHard).toBe(true);
    expect(d.shouldSaveCheckpoint).toBe(true);
    expect(budget.hasTriggeredHard()).toBe(true);
  });

  it("pauses on hard cost even when tokens are under hard token limit", () => {
    const budget = new TaskBudgetController({
      softTokenLimit: 100_000,
      hardTokenLimit: 200_000,
      softCostUsd: 0.01,
      hardCostUsd: 0.02,
      pricing: {
        inputPerMillion: 100,
        outputPerMillion: 100,
        cachedInputPerMillion: 10,
      },
    });

    // 200k input tokens * $100/1M = $20 — well over hard cost
    const soft = budget.record({
      inputTokens: 150,
      outputTokens: 0,
      estimatedCostUsd: 0.015,
    });
    expect(soft.action).toBe("compact_and_downgrade");

    const hard = budget.record({
      inputTokens: 50,
      outputTokens: 0,
      estimatedCostUsd: 0.01,
    });
    expect(hard.action).toBe("pause_for_approval");
    expect(hard.totals.estimatedCostUsd).toBeGreaterThanOrEqual(0.02);
  });
});

// ---------------------------------------------------------------------------
// Git checkpoint time-machine
// ---------------------------------------------------------------------------

describe("X1-C TurnCheckpointManager time-machine", () => {
  it("edits across 3 turns, leaves git log/stash list untouched, restores turn 1, diffs 1→3", () => {
    const root = tempRoot();
    initGitRepo(root);

    const logBefore = gitOut(root, "log --oneline");
    const stashBefore = gitOut(root, "stash list");
    const headBefore = gitOut(root, "rev-parse HEAD");

    const mgr = createTurnCheckpointManager(root);

    // Turn 1 — initial edit
    writeFileSync(join(root, "src", "app.ts"), "export const a = 1;\n", "utf8");
    const ck1 = mgr.createCheckpoint({ turn: 1, label: "after-first-edit" });
    expect(ck1.treeSha).toMatch(/^[a-f0-9]{40}$/);
    expect(ck1.turn).toBe(1);
    expect(readFileSync(join(root, "src", "app.ts"), "utf8")).toBe(
      "export const a = 1;\n",
    );

    // Turn 2 — further edit + new file
    writeFileSync(join(root, "src", "app.ts"), "export const a = 2;\n", "utf8");
    writeFileSync(join(root, "src", "util.ts"), "export const u = 1;\n", "utf8");
    const ck2 = mgr.createCheckpoint({ turn: 2, label: "after-second-edit" });
    expect(ck2.checkpointId).not.toBe(ck1.checkpointId);

    // Turn 3 — more edits
    writeFileSync(join(root, "src", "app.ts"), "export const a = 3;\n", "utf8");
    writeFileSync(join(root, "src", "util.ts"), "export const u = 3;\n", "utf8");
    writeFileSync(join(root, "src", "new.ts"), "export const n = 1;\n", "utf8");
    const ck3 = mgr.createCheckpoint({ turn: 3, label: "after-third-edit" });

    // Pollution check: git log and stash list untouched; HEAD unchanged.
    expect(gitOut(root, "log --oneline")).toBe(logBefore);
    expect(gitOut(root, "stash list")).toBe(stashBefore);
    expect(gitOut(root, "rev-parse HEAD")).toBe(headBefore);

    // Diff between turn 1 and turn 3
    const diff = mgr.diffBetweenCheckpoints(ck1.checkpointId, ck3.checkpointId);
    expect(diff.unifiedDiff.length).toBeGreaterThan(0);
    expect(diff.unifiedDiff).toContain("export const a = 1");
    expect(diff.unifiedDiff).toContain("export const a = 3");
    expect(diff.changedFiles.some((f) => f.includes("app.ts"))).toBe(true);
    expect(diff.changedFiles.some((f) => f.includes("util.ts"))).toBe(true);
    expect(diff.changedFiles.some((f) => f.includes("new.ts"))).toBe(true);

    // Restore turn 1 cleanly
    const restored = mgr.restoreCheckpoint(ck1.checkpointId);
    expect(restored.headUnchanged).toBe(true);
    expect(gitOut(root, "rev-parse HEAD")).toBe(headBefore);
    expect(gitOut(root, "log --oneline")).toBe(logBefore);
    expect(gitOut(root, "stash list")).toBe(stashBefore);

    expect(readFileSync(join(root, "src", "app.ts"), "utf8")).toBe(
      "export const a = 1;\n",
    );
    expect(existsSync(join(root, "src", "util.ts"))).toBe(false);
    expect(existsSync(join(root, "src", "new.ts"))).toBe(false);

    // Manager still lists all three checkpoints
    expect(mgr.list()).toHaveLength(3);
    expect(mgr.get(ck2.checkpointId)?.label).toBe("after-second-edit");
  });

  it("throws on unknown checkpoint id", () => {
    const root = tempRoot();
    initGitRepo(root);
    const mgr = new TurnCheckpointManager({ workspaceRoot: root });
    expect(() => mgr.restoreCheckpoint("missing")).toThrow(/not found/i);
    expect(() => mgr.diffBetweenCheckpoints("a", "b")).toThrow(/not found/i);
  });
});

// ---------------------------------------------------------------------------
// Live steering queue
// ---------------------------------------------------------------------------

describe("X1-C LiveSteeringQueue", () => {
  it("drains urgent items first and acknowledges via callback", async () => {
    const queue = createLiveSteeringQueue();
    const acked: string[] = [];
    queue.onAcknowledge((item) => {
      acked.push(item.id);
    });

    await queue.enqueue({
      id: "n1",
      text: "prefer smaller patches",
      priority: "normal",
    });
    await queue.enqueue({
      id: "u1",
      text: "STOP editing auth.ts",
      priority: "urgent",
    });
    await queue.enqueue({
      id: "n2",
      text: "run unit tests next",
      priority: "normal",
    });
    await queue.enqueue({
      id: "u2",
      text: "switch to the failing test file",
      priority: "urgent",
    });

    expect(queue.size()).toBe(4);
    const peeked = queue.peek();
    expect(peeked.map((i) => i.id)).toEqual(["u1", "u2", "n1", "n2"]);

    const drained = queue.drainForNextStep();
    expect(drained.urgentCount).toBe(2);
    expect(drained.normalCount).toBe(2);
    expect(drained.items.map((i) => i.id)).toEqual(["u1", "u2", "n1", "n2"]);
    expect(drained.directives[0]).toContain("URGENT");
    expect(drained.directives[0]).toContain("STOP editing auth.ts");
    expect(drained.directives[2]).toContain("STEER");
    expect(acked).toEqual(["u1", "u2", "n1", "n2"]);
    expect(queue.size()).toBe(0);

    // Second drain is empty
    const empty = queue.drainForNextStep();
    expect(empty.items).toEqual([]);
    expect(empty.directives).toEqual([]);
  });

  it("supports sync enqueue and formatSteeringDirective", () => {
    const queue = new LiveSteeringQueue();
    queue.enqueueSync({
      id: "x",
      text: "pivot to README",
      priority: "urgent",
      timestamp: "2026-01-01T00:00:00.000Z",
    });
    const [item] = queue.peek();
    expect(formatSteeringDirective(item!)).toBe(
      "[URGENT mid-run steering id=x] pivot to README",
    );
  });

  it("serializes concurrent enqueue via async chain", async () => {
    const queue = createLiveSteeringQueue();
    await Promise.all([
      queue.enqueue({ id: "a", text: "a", priority: "normal" }),
      queue.enqueue({ id: "b", text: "b", priority: "urgent" }),
      queue.enqueue({ id: "c", text: "c", priority: "normal" }),
    ]);
    expect(queue.size()).toBe(3);
    const drained = await queue.drainForNextStepAsync();
    expect(drained.items).toHaveLength(3);
    expect(drained.items[0]?.priority).toBe("urgent");
  });
});
