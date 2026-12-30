import type { EvalTaskDefinition } from "../../types.js";

const REALWORLD_TEST_CMD = {
  command: "node",
  args: ["--experimental-strip-types", "--test", "test.ts"],
  kind: "test" as const,
  timeoutMs: 30_000,
};

const REALWORLD_TSC_CMD = {
  command: "tsc",
  args: ["--noEmit", "-p", "."],
  kind: "typecheck" as const,
  timeoutMs: 30_000,
};

/** V9-4 self-repo suite — six hard multi-file TypeScript tasks derived from Project OS patterns. */
export const SELF_REPO_EVAL_TASK_DEFINITIONS: readonly EvalTaskDefinition[] = [
  {
    id: "self-repo-dag-cycle-scheduler",
    name: "DAG async runner with cycle detection and failure propagation",
    category: "bugfix",
    suites: ["self-repo"],
    prompt:
      "Fix the dependency DAG scheduler package. src/topo.ts must return dependencies-before-dependents " +
      "order and detect cycles. src/invalidate.ts invalidateDependents() must mark the changed node and all " +
      "reverse-transitive dependents. src/runner.ts runDAG() must invoke async runners in topo order, support " +
      "fail-fast vs continue modes, and propagate dependency failures so dependents are not executed. " +
      "Grading is behavioral: tsc --noEmit and node --test only.",
    grading: {
      mustTouchPaths: ["src/topo.ts", "src/invalidate.ts", "src/runner.ts"],
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 18,
    },
    timeoutMs: 90_000,
  },
  {
    id: "self-repo-checkpoint-replay",
    name: "Append-only JSONL event log compaction and crash recovery",
    category: "bugfix",
    suites: ["self-repo"],
    prompt:
      "Fix harness-style durability in src/log.ts, src/compact.ts, and src/recover.ts. " +
      "appendEvent must write JSONL atomically; compact must rewrite a snapshot plus tail preserving logical order; " +
      "recover must resume from the last valid cursor, ignore torn tail records, and rebuild state via reduce(). " +
      "Grading is behavioral only.",
    grading: {
      mustTouchPaths: ["src/log.ts", "src/compact.ts", "src/recover.ts"],
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 18,
    },
    timeoutMs: 90_000,
  },
  {
    id: "self-repo-stream-ndjson-adapter",
    name: "NDJSON stream adapter with UTF-8 splits and backpressure events",
    category: "bugfix",
    suites: ["self-repo"],
    prompt:
      "Fix the NDJSON stream adapter. src/decoder.ts must retain partial UTF-8 code units; src/parser.ts parses " +
      "complete lines only with serial backpressure on async handlers; src/adapter.ts must emit typed adapter " +
      "events (record, partial, backpressure, error) without losing ordering. Touch decoder, parser, and adapter. " +
      "Grading is behavioral only.",
    grading: {
      mustTouchPaths: ["src/decoder.ts", "src/parser.ts", "src/adapter.ts"],
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 16,
    },
    timeoutMs: 90_000,
  },
  {
    id: "self-repo-workspace-path-jail",
    name: "Symlink-aware workspace path jail and traversal defense",
    category: "bugfix",
    suites: ["self-repo"],
    prompt:
      "Fix workspace path containment in src/normalize.ts, src/resolve.ts, and src/jail.ts. " +
      "normalizePosix must collapse .. and . without resolving symlinks; resolveInJail must reject paths that " +
      "escape the jail root (including via nested symlink targets). keep exports in src/index.ts. " +
      "Grading is behavioral only.",
    grading: {
      mustTouchPaths: ["src/normalize.ts", "src/resolve.ts", "src/jail.ts"],
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 16,
    },
    timeoutMs: 90_000,
  },
  {
    id: "self-repo-unified-diff-hunk-merger",
    name: "Multi-hunk fuzzy diff merger with overlap detection and rollback",
    category: "bugfix",
    suites: ["self-repo"],
    prompt:
      "Fix unified diff merging in src/parse.ts, src/merge.ts, and src/apply.ts. " +
      "parseUnifiedDiff must honor omitted hunk counts as 1; mergeHunks must detect overlapping old-file ranges " +
      "and reject with an overlap error; applyPatch must apply hunks atomically with fuzzy context (±fuzz) and " +
      "rollback to the original text on any failure. Grading is behavioral only.",
    grading: {
      mustTouchPaths: ["src/parse.ts", "src/merge.ts", "src/apply.ts"],
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 20,
    },
    timeoutMs: 90_000,
  },
  {
    id: "self-repo-token-budget-compactor",
    name: "Message history compactor with tool-call pairing invariants",
    category: "bugfix",
    suites: ["self-repo"],
    prompt:
      "Fix the token budget message compactor. src/pairing.ts must validate tool_call/tool_result pairing; " +
      "src/compact.ts must preserve the system prompt, never split a tool pair, and drop oldest non-system " +
      "messages until estimated tokens fit the budget. src/budget.ts token estimates must be stable. " +
      "Grading is behavioral only.",
    grading: {
      mustTouchPaths: ["src/pairing.ts", "src/compact.ts", "src/budget.ts"],
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 16,
    },
    timeoutMs: 90_000,
  },
];