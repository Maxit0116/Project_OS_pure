import type { EvalTaskDefinition } from "../../types.js";
import { REAL_REPO_REPLAY_TASK_IDS } from "./bugs.js";
import { gradingCommandsForTask } from "./snapshot-engine.js";

function vitestCmd(taskId: (typeof REAL_REPO_REPLAY_TASK_IDS)[number]) {
  const { testArgs } = gradingCommandsForTask(taskId);
  return {
    command: "node",
    args: testArgs,
    kind: "test" as const,
    timeoutMs: 90_000,
  };
}

function tscCmd() {
  return {
    command: "tsc",
    args: ["--noEmit", "-p", "tsconfig.real-repo-replay.json"],
    kind: "typecheck" as const,
    timeoutMs: 60_000,
  };
}

/**
 * V13-1 Path C — Full-Repo Commit-Replay Benchmark (`--suite real-repo-replay`).
 *
 * Prompts contain ZERO file paths / line numbers. Agents must discover the
 * correct module across the real Project OS TypeScript tree. Grading is 100%
 * behavioral (real vitest file(s) + focused tsc --noEmit) with minChangedPaths
 * only — no brittle mustTouchPaths.
 */
export const REAL_REPO_REPLAY_EVAL_TASK_DEFINITIONS: readonly EvalTaskDefinition[] =
  [
    {
      id: "real-repo-replay-hang-heredoc",
      name: "Preserve bash heredoc newlines when injecting node --test timeout",
      category: "bugfix",
      suites: ["real-repo-replay"],
      prompt:
        "Operators running confined coding agents report that multiline bash scripts " +
        "that use heredocs (cat <<'EOF' … EOF) are being flattened into a single line " +
        "whenever the harness auto-injects a node --test timeout flag. Newlines inside " +
        "the heredoc body must be preserved byte-for-byte; only a surgical --test-timeout " +
        "flag should be spliced after a standalone --test token. Quoted paths with spaces " +
        "must also survive. Non-node-test commands must remain unchanged. Discover the " +
        "timeout-injection helper in this repository, fix the regression, and verify with " +
        "the existing unit tests. Behavioral grading only.",
      grading: {
        minChangedPaths: 1,
        commands: [
          vitestCmd("real-repo-replay-hang-heredoc"),
          tscCmd(),
        ],
        maxTurns: 28,
      },
      timeoutMs: 240_000,
    },
    {
      id: "real-repo-replay-compactor-pairing",
      name: "Keep tool_call / tool_result pairing through context compaction stubs",
      category: "bugfix",
      suites: ["real-repo-replay"],
      prompt:
        "Long coding sessions that cross the context high-watermark are leaving the " +
        "model with tool results that no longer pair to any assistant tool_call id. " +
        "Surgical tool-result stubs and window-summary compaction must preserve the " +
        "assistant tool_calls ↔ tool tool_call_id invariant end-to-end; if pairing " +
        "would break, compaction must refuse rather than ship unpaired transcripts. " +
        "Find the watermark micro-compactor, restore correct pairing behavior, and " +
        "rely on the existing vitest suite. Behavioral grading only.",
      grading: {
        minChangedPaths: 1,
        commands: [
          vitestCmd("real-repo-replay-compactor-pairing"),
          tscCmd(),
        ],
        maxTurns: 28,
      },
      timeoutMs: 240_000,
    },
    {
      id: "real-repo-replay-patch-ambiguity",
      name: "Refuse ambiguous indent-normalized patch matches",
      category: "bugfix",
      suites: ["real-repo-replay"],
      prompt:
        "Precision file edits that fall back to indent-normalized matching are silently " +
        "rewriting the first of several equally indented clones instead of refusing. " +
        "When a search block matches more than once after exact / line-trimmed / " +
        "indent-normalized tiers, the editor must return an edit_mismatch ambiguity " +
        "error (unless replaceAll is set) and leave the buffer untouched. Unique " +
        "indent-normalized matches should still apply and re-base indentation onto the " +
        "target. Locate the patch applier, restore the ambiguity guard, and verify with " +
        "the real unit tests. Behavioral grading only.",
      grading: {
        minChangedPaths: 1,
        commands: [
          vitestCmd("real-repo-replay-patch-ambiguity"),
          tscCmd(),
        ],
        maxTurns: 28,
      },
      timeoutMs: 240_000,
    },
    {
      id: "real-repo-replay-bon-scoring",
      name: "Best-of-N candidate scoring and winner promotion",
      category: "bugfix",
      suites: ["real-repo-replay"],
      prompt:
        "Conditional Best-of-N worktree escalation is promoting the wrong candidate: " +
        "verified / typecheck-clean attempts lose to dirtier ones, and tie-breaks prefer " +
        "later attempts instead of the earliest equally scored attempt. Scoring must " +
        "reward verified passes and clean typechecks, penalize test failures and fat " +
        "diffs, and pick the highest score with deterministic earlier-attempt ties so " +
        "winner promotion copies the correct isolated worktree back to the target. " +
        "Discover the Best-of-N runner, fix scoring/selection, and use the existing " +
        "tests. Behavioral grading only.",
      grading: {
        minChangedPaths: 1,
        commands: [
          vitestCmd("real-repo-replay-bon-scoring"),
          tscCmd(),
        ],
        maxTurns: 28,
      },
      timeoutMs: 240_000,
    },
    {
      id: "real-repo-replay-ts-query-refs",
      name: "Semantic TypeScript references without string-grep decoys",
      category: "bugfix",
      suites: ["real-repo-replay"],
      prompt:
        "The on-demand TypeScript query helper is reporting comment text and string " +
        "literals as symbol references. Reference collection must use the type checker " +
        "symbol identity (not a raw text scan of every line that happens to contain the " +
        "name) so decoy comments/strings are excluded while real import and call sites " +
        "still appear. Restore semantic reference filtering and confirm with the module's " +
        "vitest suite. Behavioral grading only.",
      grading: {
        minChangedPaths: 1,
        commands: [
          vitestCmd("real-repo-replay-ts-query-refs"),
          tscCmd(),
        ],
        maxTurns: 28,
      },
      timeoutMs: 240_000,
    },
    {
      id: "real-repo-replay-sandbox-bind",
      name: "Expand sandbox .bin dirs to parent node_modules for RO binds",
      category: "bugfix",
      suites: ["real-repo-replay"],
      prompt:
        "Offline OS-sandbox runs that inject a host node_modules/.bin directory onto " +
        "PATH are failing because relative shims inside .bin cannot resolve once only " +
        "that .bin directory is read-only bound. Toolchain expansion must also include " +
        "the parent node_modules directory and the realpath parents of symlink targets " +
        "so tsc/vitest shims resolve without creating broken relative symlinks into the " +
        "sandbox. Fix the toolchain read-only root expansion and verify with the " +
        "existing unit tests. Behavioral grading only.",
      grading: {
        minChangedPaths: 1,
        commands: [
          vitestCmd("real-repo-replay-sandbox-bind"),
          tscCmd(),
        ],
        maxTurns: 28,
      },
      timeoutMs: 240_000,
    },
  ];

if (
  REAL_REPO_REPLAY_EVAL_TASK_DEFINITIONS.length !==
  REAL_REPO_REPLAY_TASK_IDS.length
) {
  throw new Error("real-repo-replay task definitions out of sync with bug map");
}
