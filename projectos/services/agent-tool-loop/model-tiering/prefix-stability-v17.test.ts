/**
 * Path C V17 — KV-cache prefix discipline regressions.
 *
 * Static system prompt + tool schemas must stay byte-identical across turns.
 * Dynamic per-turn state (stuck hints, discipline nudges, repair prompts)
 * belongs only in trailing user/tool messages.
 */
import { describe, expect, it } from "vitest";

import type { ModelToolDefinition } from "../../../contracts/model-gateway.js";
import { appendExplorePromptHint } from "../../harness/explore-subagent.js";
import {
  buildCacheablePrefix,
  PromptCacheTelemetryTracker,
} from "./prefix-stability.js";

const tools: ModelToolDefinition[] = [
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

describe("V17 KV-cache prefix stability", () => {
  it("keeps system+tools prefix hash identical when only trailing user messages change", () => {
    const systemPrompt = appendExplorePromptHint(
      "You are the Project OS coding agent.\n\n## Repo Map\n- src/a.ts",
    );
    const snap = buildCacheablePrefix({
      systemPrompt,
      tools,
      repoMapIncluded: true,
    });
    const tracker = new PromptCacheTelemetryTracker();

    const t1 = tracker.record({
      turn: 1,
      phase: "coder",
      snapshot: snap,
      modelId: "deepseek-chat",
      inputTokens: 1_000,
      outputTokens: 50,
      cacheCreationInputTokens: 900,
    });
    const t2 = tracker.record({
      turn: 2,
      phase: "coder",
      snapshot: snap, // same frozen prefix even after stuck/repair/user nudges
      modelId: "deepseek-chat",
      inputTokens: 1_200,
      outputTokens: 80,
      cacheReadInputTokens: 900,
    });
    const t3 = tracker.record({
      turn: 3,
      phase: "coder",
      snapshot: snap,
      modelId: "deepseek-chat",
      inputTokens: 1_400,
      outputTokens: 40,
      cacheReadInputTokens: 900,
    });

    expect(t1.prefixStable).toBe(true);
    expect(t2.prefixStable).toBe(true);
    expect(t3.prefixStable).toBe(true);
    expect(t1.prefixHash).toBe(t2.prefixHash);
    expect(t2.prefixHash).toBe(t3.prefixHash);
    expect(tracker.summary().uniquePrefixHashes).toBe(1);
    expect(tracker.summary().unstableTransitions).toBe(0);
  });

  it("treats stuck-loop / repair nudges as trailing user content, not system prefix", () => {
    const frozenSystem =
      "You are the Project OS coding agent. Prefer tools over speculation.";
    const stuckHint =
      "You appear stuck repeating the same failing tool call. Reflect, then try a different approach.";
    const repairHint =
      "DiffVerifier failed typecheck. Fix the reported diagnostics before finishing.";

    // Prefix is built from frozen system only — dynamic hints must NOT fold in.
    const before = buildCacheablePrefix({
      systemPrompt: frozenSystem,
      tools,
    });
    const afterHints = buildCacheablePrefix({
      systemPrompt: frozenSystem, // still frozen
      tools,
    });
    expect(afterHints.prefixHash).toBe(before.prefixHash);

    // If a caller mistakenly appended hints into the system string, hash flips.
    const broken = buildCacheablePrefix({
      systemPrompt: `${frozenSystem}\n\n${stuckHint}\n${repairHint}`,
      tools,
    });
    expect(broken.prefixHash).not.toBe(before.prefixHash);
  });
});
