import { describe, expect, it } from "vitest";

import type { ModelToolDefinition } from "../../../contracts/model-gateway.js";
import {
  assertPrefixCacheSafe,
  buildCacheablePrefix,
  canonicalizeTools,
  findVolatilePrefixMarkers,
  hashPrefixText,
  PromptCacheTelemetryTracker,
  stableStringify,
} from "./prefix-stability.js";

const toolA: ModelToolDefinition = {
  type: "function",
  function: {
    name: "read_file",
    description: "Read a file",
    parameters: { type: "object", properties: { path: { type: "string" } } },
  },
};

const toolB: ModelToolDefinition = {
  type: "function",
  function: {
    name: "edit_patch",
    description: "Apply a patch",
    parameters: {
      type: "object",
      properties: { z: { type: "string" }, a: { type: "number" } },
    },
  },
};

describe("prompt-cache prefix stability", () => {
  it("canonicalizes tools by name and sorted parameter keys", () => {
    const canonical = canonicalizeTools([toolA, toolB]);
    expect(canonical.map((t) => t.function.name)).toEqual([
      "edit_patch",
      "read_file",
    ]);
    expect(Object.keys(canonical[0]!.function.parameters.properties as object)).toEqual([
      "a",
      "z",
    ]);

    // Opposite insertion order → identical serialization.
    const left = stableStringify(canonicalizeTools([toolA, toolB]));
    const right = stableStringify(canonicalizeTools([toolB, toolA]));
    expect(left).toBe(right);
  });

  it("builds a byte-stable prefix hash across turns", () => {
    const systemPrompt =
      "You are a coding agent.\n\n## Repo Map\n- src/a.ts\n- src/b.ts";
    const snap1 = buildCacheablePrefix({
      systemPrompt,
      tools: [toolB, toolA],
      repoMapIncluded: true,
    });
    const snap2 = buildCacheablePrefix({
      systemPrompt,
      tools: [toolA, toolB],
      repoMapIncluded: true,
    });
    expect(snap1.prefixHash).toBe(snap2.prefixHash);
    expect(snap1.prefixHash).toBe(hashPrefixText(snap1.prefixText));
    expect(snap1.parts.repoMapIncluded).toBe(true);
    expect(snap1.estimatedPrefixTokens).toBeGreaterThan(0);
  });

  it("detects volatile timestamps / run ids in the system prefix", () => {
    const dirty =
      "Agent run_abc123 started at 2026-12-30T17:00:00.000Z with evt_1";
    const findings = findVolatilePrefixMarkers(dirty);
    expect(findings.length).toBeGreaterThanOrEqual(2);
    expect(() => assertPrefixCacheSafe(dirty)).toThrow(/byte-stable/i);
    expect(() =>
      assertPrefixCacheSafe("You are a careful coding agent."),
    ).not.toThrow();
  });

  it("tracks prefix hash stability telemetry across multi-turn runs", () => {
    const snapshot = buildCacheablePrefix({
      systemPrompt: "stable system",
      tools: [toolA],
    });
    const tracker = new PromptCacheTelemetryTracker();

    const t1 = tracker.record({
      turn: 1,
      phase: "planner",
      snapshot,
      modelId: "m1",
      inputTokens: 100,
      outputTokens: 20,
      cacheCreationInputTokens: 80,
    });
    expect(t1.prefixStable).toBe(true);

    const t2 = tracker.record({
      turn: 2,
      phase: "coder",
      snapshot,
      modelId: "m1",
      inputTokens: 120,
      outputTokens: 30,
      cacheReadInputTokens: 80,
    });
    expect(t2.prefixStable).toBe(true);
    expect(t2.prefixHash).toBe(t1.prefixHash);

    const broken = buildCacheablePrefix({
      systemPrompt: "stable system\nchanged",
      tools: [toolA],
    });
    const t3 = tracker.record({
      turn: 3,
      phase: "coder",
      snapshot: broken,
      modelId: "m1",
      inputTokens: 130,
      outputTokens: 10,
    });
    expect(t3.prefixStable).toBe(false);

    const summary = tracker.summary();
    expect(summary.turns).toBe(3);
    expect(summary.stableTransitions).toBe(1);
    expect(summary.unstableTransitions).toBe(1);
    expect(summary.uniquePrefixHashes).toBe(2);
    expect(summary.totalCacheReadInputTokens).toBe(80);
    expect(summary.totalCacheCreationInputTokens).toBe(80);
  });
});
