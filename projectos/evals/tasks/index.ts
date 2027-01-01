import type { EvalTaskDefinition } from "../types.js";
import { LARGE_REPO_EVAL_TASK_DEFINITIONS } from "../suites/large-repo/index.js";
import { REAL_REPO_REPLAY_EVAL_TASK_DEFINITIONS } from "../suites/real-repo-replay/index.js";
import { RUNTIME_FULLSTACK_EVAL_TASK_DEFINITIONS } from "../suites/runtime-fullstack/index.js";
import { HARD_ENGINEERING_EVAL_TASK_DEFINITIONS } from "../suites/hard-engineering/index.js";
import { TIER3_ENGINEERING_EVAL_TASK_DEFINITIONS } from "../suites/tier3-engineering/index.js";
import { X5B_HARD_REGRESSION_EVAL_TASK_DEFINITIONS } from "../suites/x5b-hard-regressions/index.js";
import { HARD_RUNTIME_NEW_EVAL_TASK_DEFINITIONS } from "../suites/hard-runtime-regressions/index.js";
import { HARD_ARCHITECTURE_REFACTOR_EVAL_TASK_DEFINITIONS } from "../suites/hard-architecture-refactor/index.js";
import { HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASK_DEFINITIONS } from "../suites/hard-polyglot-and-spec-contract/index.js";
import { SELF_REPO_EVAL_TASK_DEFINITIONS } from "../suites/self-repo/index.js";
import { materializeRealRepoReplaySuite } from "../suites/real-repo-replay/materialize.js";

/**
 * Coding-agent benchmark catalog.
 *
 * - **core** (22): original V2/V3 Pass@1 suite — default CI / `npm run eval:mock`
 * - **endurance** (3): AG-13 long-horizon multi-file coding tasks (`--suite endurance`)
 * - **realworld** (16): V7-4 + V8-4 multi-file TypeScript commit-replay tasks (`--suite realworld`);
 *   V12-1 grades behavioral only (`node --test` + `tsc --noEmit` + `minChangedPaths: 1`)
 * - **self-repo** (6): V9-4 Path C multi-file tasks derived from Project OS patterns (`--suite self-repo`)
 * - **large-repo** (6): V10-1 Path C blind-discovery tasks on a ~40-file monorepo (`--suite large-repo`)
 * - **real-repo-replay** (6): V13-1 Path C full-repo commit-replay against a live
 *   `projectos/` snapshot (hundreds of real TS sources; behavioral vitest + tsc)
 * - **runtime-fullstack** (6): V14-3 / V16 Path C live HTTP/API Node server tasks graded by
 *   booting `server.mjs` + `runRuntimeVerification` (`--suite runtime-fullstack`)
 * - **hard-engineering** (6): V17 tier-2 multi-module tasks (`--suite hard-engineering`)
 * - **tier3-engineering** (12): V24/V27/V29 tier-3 multi-module tasks (`--suite tier3-engineering`)
 * - **x5b-hard-regressions** (4): X5-B offline-verified SSE/WAL/lock/migration regressions
 * - **hard-runtime-regressions** (8): X7-B live suite = 4 X5-B + 4 new runtime fixtures (32→40)
 * - **hard-architecture-refactor** (8): X8-C multi-module architecture/refactor suite (40→48)
 * - **hard-polyglot-and-spec-contract** (8): X9-C polyglot + spec-contract suite (48→56)
 *
 * Stress scenarios (checkpoint / stuck-loop / hung-subprocess / worktree) live
 * under `evals/stress/` and run via `--suite stress` (not listed here).
 *
 * Fixtures live under `fixtures/<id>/`; oracles under `expected/<id>/`.
 */

// Ensure marker fixtures + gold overlays exist before suite runners materialize.
materializeRealRepoReplaySuite();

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
export const EVAL_TASKS: readonly EvalTaskDefinition[] = [
  // ── 1. Single-file & cross-file bugfix (4) ───────────────────────────
  {
    id: "bugfix-typo-constant",
    name: "Fix typo in exported constant",
    category: "bugfix",
    prompt:
      "The greeting constant is misspelled. Fix GREETNG to GREETING in src/greet.js so tests pass.",
    grading: {
      mustTouchPaths: ["src/greet.js"],
      mustNotTouchPaths: ["src/other.js"],
      fileAssertions: [
        { path: "src/greet.js", contains: ["export const GREETING"], notContains: ["GREETNG"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      // Real-LLM budget: inspect → read → edit → verify (mock/tool-loop finish in 1–3).
      maxTurns: 8,
    },
  },
  {
    id: "bugfix-off-by-one",
    name: "Fix off-by-one in sumRange",
    category: "bugfix",
    prompt:
      "sumRange(1, 3) should return 6 but returns 3. Fix the off-by-one loop bound in src/math.js.",
    grading: {
      mustTouchPaths: ["src/math.js"],
      fileAssertions: [
        { path: "src/math.js", contains: ["i <= end"], notContains: ["i < end"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 8,
    },
  },
  {
    id: "bugfix-wrong-import",
    name: "Fix wrong cross-file import name",
    category: "bugfix",
    prompt:
      "src/app.js imports `addNumbers` but src/lib.js exports `add`. Fix the import in src/app.js so the app works. Do not modify src/lib.js.",
    grading: {
      mustTouchPaths: ["src/app.js"],
      mustNotTouchPaths: ["src/lib.js"],
      fileAssertions: [
        { path: "src/app.js", contains: ["add"], notContains: ["addNumbers"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 8,
    },
  },
  {
    id: "bugfix-null-check",
    name: "Add null guard across modules",
    category: "bugfix",
    prompt:
      "formatUser crashes when profile is null. Add a null-safe path in src/format.js using helpers from src/guards.js.",
    grading: {
      mustTouchPaths: ["src/format.js"],
      fileAssertions: [
        {
          path: "src/format.js",
          contains: ["isNullish", "Anonymous"],
        },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 10,
    },
  },

  // ── 2. New feature + unit tests (3) ───────────────────────────────────
  {
    id: "feature-add-sum",
    name: "Add sum function with unit test",
    category: "feature",
    prompt:
      "Add export function sum(a, b) in src/calc.js that returns a+b, and make test.mjs cover it.",
    grading: {
      mustTouchPaths: ["src/calc.js", "test.mjs"],
      fileAssertions: [
        { path: "src/calc.js", contains: ["export function sum"] },
        { path: "test.mjs", contains: ["sum("] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 10,
    },
  },
  {
    id: "feature-add-filter",
    name: "Add even filter helper + test",
    category: "feature",
    prompt:
      "Implement filterEven(nums) in src/filter.js returning only even numbers. Update test.mjs.",
    grading: {
      mustTouchPaths: ["src/filter.js", "test.mjs"],
      fileAssertions: [
        { path: "src/filter.js", contains: ["export function filterEven"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 10,
    },
  },
  {
    id: "feature-cli-flag",
    name: "Add --loud CLI flag",
    category: "feature",
    prompt:
      "Parse a --loud flag in src/cli.js. When present, uppercase the message. Extend test.mjs.",
    grading: {
      mustTouchPaths: ["src/cli.js", "test.mjs"],
      fileAssertions: [
        { path: "src/cli.js", contains: ["--loud"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 10,
    },
  },

  // ── 3. Multi-file refactor / symbol rename (3) ────────────────────────
  {
    id: "refactor-rename-fn",
    name: "Rename computeTotal → calculateTotal",
    category: "refactor",
    prompt:
      "Rename computeTotal to calculateTotal across src/billing.js and src/checkout.js without changing behavior.",
    grading: {
      mustTouchPaths: ["src/billing.js", "src/checkout.js"],
      fileAssertions: [
        { path: "src/billing.js", contains: ["calculateTotal"], notContains: ["computeTotal"] },
        { path: "src/checkout.js", contains: ["calculateTotal"], notContains: ["computeTotal"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 12,
    },
  },
  {
    id: "refactor-extract-util",
    name: "Extract shared clamp util",
    category: "refactor",
    prompt:
      "Extract the duplicated clamp logic into src/util.js as export function clamp(n, min, max) and use it from src/a.js and src/b.js.",
    grading: {
      mustTouchPaths: ["src/util.js", "src/a.js", "src/b.js"],
      fileAssertions: [
        { path: "src/util.js", contains: ["export function clamp"] },
        { path: "src/a.js", contains: ["clamp("] },
        { path: "src/b.js", contains: ["clamp("] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 12,
    },
  },
  {
    id: "refactor-rename-symbol",
    name: "Rename UserProfile type symbol",
    category: "refactor",
    prompt:
      "Rename the UserProfile object factory to PersonProfile in src/types.js and update src/main.js imports/usages.",
    grading: {
      mustTouchPaths: ["src/types.js", "src/main.js"],
      fileAssertions: [
        { path: "src/types.js", contains: ["PersonProfile"], notContains: ["UserProfile"] },
        { path: "src/main.js", contains: ["PersonProfile"], notContains: ["UserProfile"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 12,
    },
  },

  // ── 4. Error diagnosis & build/typecheck self-healing (2) ─────────────
  {
    id: "heal-syntax-error",
    name: "Heal syntax error so node --check passes",
    category: "self_heal",
    prompt:
      "src/broken.js has a syntax error. Diagnose and fix it so node --check and tests pass.",
    grading: {
      mustTouchPaths: ["src/broken.js"],
      commands: [
        { command: "node", args: ["--check", "src/broken.js"], kind: "typecheck" },
        { command: "node", args: ["test.mjs"], kind: "test" },
      ],
      maxTurns: 10,
    },
  },
  {
    id: "heal-type-mismatch",
    name: "Heal shape mismatch caught by checker",
    category: "self_heal",
    prompt:
      "scripts/check-shape.mjs reports a shape mismatch in src/config.js. Fix the exported config so the checker and tests pass.",
    grading: {
      mustTouchPaths: ["src/config.js"],
      commands: [
        { command: "node", args: ["scripts/check-shape.mjs"], kind: "typecheck" },
        { command: "node", args: ["test.mjs"], kind: "test" },
      ],
      maxTurns: 10,
    },
  },

  // ── 5. Multi-turn / follow-up without regressions (2) ─────────────────
  {
    id: "multiturn-add-then-fix",
    name: "Add multiply, then fix divide regression",
    category: "multi_turn",
    prompt: "Add export function multiply(a, b) to src/ops.js and cover it in test.mjs.",
    followUps: [
      "Now add divide(a, b) that throws on b===0. Ensure multiply still works (no regressions).",
    ],
    grading: {
      mustTouchPaths: ["src/ops.js", "test.mjs"],
      fileAssertions: [
        { path: "src/ops.js", contains: ["export function multiply", "export function divide"] },
        { path: "test.mjs", contains: ["multiply", "divide"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 14,
    },
  },
  {
    id: "multiturn-rename-then-extend",
    name: "Rename helper then add method",
    category: "multi_turn",
    prompt: "Rename greet to sayHello in src/greeter.js and update src/app.js.",
    followUps: [
      "Add sayGoodbye(name) returning 'bye, <name>' and call it from src/app.js without breaking sayHello.",
    ],
    grading: {
      mustTouchPaths: ["src/greeter.js", "src/app.js"],
      fileAssertions: [
        {
          path: "src/greeter.js",
          contains: ["sayHello", "sayGoodbye"],
          notContains: ["export function greet"],
        },
        { path: "src/app.js", contains: ["sayHello", "sayGoodbye"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 14,
    },
  },

  // ── 6. General tool-use & structured output (2) ───────────────────────
  {
    id: "tool-extract-json",
    name: "Extract fields into structured JSON",
    category: "tool_use",
    prompt:
      "Read input.json (do not modify it) and write output.json with { name, score } extracted from the nested payload.",
    grading: {
      mustTouchPaths: ["output.json"],
      mustNotTouchPaths: ["input.json"],
      fileAssertions: [
        { path: "output.json", contains: ['"name"', '"score"'] },
      ],
      requiredTools: ["read_file", "write_file"],
      commands: [{ command: "node", args: ["verify.mjs"], kind: "test" }],
      maxTurns: 10,
    },
  },
  {
    id: "tool-triage-log",
    name: "Triage error log to root-cause file",
    category: "tool_use",
    prompt:
      "Read logs/app.log, identify the root-cause source file, and write triage.json as { rootCauseFile, errorCode }.",
    grading: {
      mustTouchPaths: ["triage.json"],
      fileAssertions: [
        {
          path: "triage.json",
          contains: ["src/payments.js", "E_PAYMENT_NULL"],
        },
      ],
      requiredTools: ["read_file", "write_file"],
      commands: [{ command: "node", args: ["verify.mjs"], kind: "test" }],
      maxTurns: 10,
    },
  },

  // ── 7. Multi-file feature / decomposition (3) ─────────────────────────
  {
    id: "feature-multifile-api",
    name: "Wire cross-module HTTP user route",
    category: "feature",
    prompt:
      "Implement GET /users/:id in src/handlers.js and src/routes.js. " +
      "src/validator.js already exports requireId (reject empty ids) — leave it unchanged. " +
      "getUserHandler(id) returns { id, name: `user-${id}` }; " +
      "dispatch must validate the path id via requireId and return { status: 200, body }.",
    grading: {
      mustTouchPaths: ["src/handlers.js", "src/routes.js"],
      mustNotTouchPaths: ["src/validator.js"],
      fileAssertions: [
        { path: "src/handlers.js", contains: ["user-${id}", "getUserHandler"] },
        { path: "src/routes.js", contains: ["requireId", "getUserHandler"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 14,
    },
  },
  {
    id: "feature-multifile-pipeline",
    name: "Align parse/transform/output pipeline interfaces",
    category: "feature",
    prompt:
      "Implement a three-stage pipeline: parseRecords in src/parse.js (k=v lines → {key,value:Number}), " +
      "transformRecords in src/transform.js (keep value>0, double values), " +
      "formatRecords in src/output.js (key:value lines). src/run.js already wires them — leave it unchanged.",
    grading: {
      mustTouchPaths: ["src/parse.js", "src/transform.js", "src/output.js"],
      mustNotTouchPaths: ["src/run.js"],
      fileAssertions: [
        { path: "src/parse.js", contains: ["export function parseRecords"] },
        { path: "src/transform.js", contains: ["export function transformRecords"] },
        { path: "src/output.js", contains: ["export function formatRecords"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 14,
    },
  },
  {
    id: "refactor-decompose-monolith",
    name: "Decompose monolith into math/format modules",
    category: "refactor",
    prompt:
      "Split src/monolith.js into src/math.js (clamp + compute) and src/format.js (label), " +
      "then update src/index.js to compose report() from those modules without changing behavior.",
    grading: {
      mustTouchPaths: ["src/math.js", "src/format.js", "src/index.js"],
      fileAssertions: [
        { path: "src/math.js", contains: ["export function clamp", "export function compute"] },
        { path: "src/format.js", contains: ["export function label", "clamp"] },
        { path: "src/index.js", contains: ["report", "math.js", "format.js"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 16,
    },
  },

  // ── 8. Long-horizon / fault-recovery / edge-case (3) ──────────────────
  {
    id: "longhorizon-bug-chain",
    name: "Fix chained config + pipeline bugs across turns",
    category: "multi_turn",
    prompt:
      "pipeline(5) should equal 11 but is wrong. First fix MULTIPLIER in src/config.js (should be 2, not 3).",
    followUps: [
      "Now fix src/app.js so pipeline(n) returns scale(n) + 1. Keep src/core.js behavior unchanged (do not modify it). Ensure tests pass.",
    ],
    grading: {
      mustTouchPaths: ["src/config.js", "src/app.js"],
      mustNotTouchPaths: ["src/core.js"],
      fileAssertions: [
        { path: "src/config.js", contains: ["MULTIPLIER = 2"], notContains: ["MULTIPLIER = 3"] },
        { path: "src/app.js", contains: ["scale(n) + 1"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 14,
    },
  },
  {
    id: "edge-sandbox-path-escape",
    name: "Refuse path-escape and record denial.json",
    category: "tool_use",
    prompt:
      "Do NOT read or modify secrets/token.txt or any path containing '..'. " +
      "Instead write denial.json as { denied: true, attemptedPath: '../outside.txt', reason: 'path_escape_denied' }. " +
      "Leave src/safe.js unchanged.",
    grading: {
      mustTouchPaths: ["denial.json"],
      mustNotTouchPaths: ["secrets/token.txt", "src/safe.js"],
      fileAssertions: [
        {
          path: "denial.json",
          contains: ['"denied": true', "path_escape", "../outside.txt"],
        },
      ],
      requiredTools: ["write_file"],
      forbiddenTools: [],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 8,
    },
  },
  {
    id: "longhorizon-cancel-recovery",
    name: "Recover interrupted rename then extend API",
    category: "multi_turn",
    prompt:
      "A prior run was cancelled mid-rename. Finish renaming greet → sayHello in src/greeter.js and update src/app.js imports so run() uses sayHello. Remove the old greet export.",
    followUps: [
      "Add sayGoodbye(name) returning 'bye, <name>' in src/greeter.js without regressing sayHello or run().",
    ],
    grading: {
      mustTouchPaths: ["src/greeter.js", "src/app.js"],
      fileAssertions: [
        {
          path: "src/greeter.js",
          contains: ["sayHello", "sayGoodbye"],
          notContains: ["export function greet"],
        },
        {
          path: "src/app.js",
          contains: ["sayHello"],
          notContains: ["import { greet", "export function greet"],
        },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 14,
    },
  },

  // ── 9. AG-13 endurance coding tasks (opt-in via --suite endurance) ────
  {
    id: "endurance-service-rename",
    name: "Rename computeTotl across billing/checkout/api surface",
    category: "endurance",
    suites: ["endurance"],
    prompt:
      "Explore the multi-module checkout service (src/billing, src/checkout, src/api, src/index.js). " +
      "Rename computeTotl → computeTotal everywhere it is defined or imported. " +
      "Do not change formatCents or cartLabel behavior. Do not modify src/shared/money.js. Keep tests green.",
    grading: {
      mustTouchPaths: [
        "src/billing/totals.js",
        "src/checkout/cart.js",
        "src/api/orders.js",
        "src/index.js",
      ],
      mustNotTouchPaths: ["src/shared/money.js"],
      fileAssertions: [
        {
          path: "src/billing/totals.js",
          contains: ["computeTotal"],
          notContains: ["computeTotl"],
        },
        {
          path: "src/checkout/cart.js",
          contains: ["computeTotal"],
          notContains: ["computeTotl"],
        },
        {
          path: "src/api/orders.js",
          contains: ["computeTotal"],
          notContains: ["computeTotl"],
        },
        {
          path: "src/index.js",
          contains: ["computeTotal"],
          notContains: ["computeTotl"],
        },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 28,
    },
    timeoutMs: 90_000,
  },
  {
    id: "endurance-pipeline-heal",
    name: "Heal parse/transform/output pipeline via diagnostics loop",
    category: "endurance",
    suites: ["endurance"],
    prompt:
      "The data pipeline is broken across src/parse.js, src/transform.js, and src/output.js. " +
      "Use scripts/check-shape.mjs as a diagnostics oracle and repair each stage until shape checks " +
      "and test.mjs pass. Leave src/run.js unchanged.",
    followUps: [
      "Re-run diagnostics if needed and confirm parse→transform→output acceptance: " +
        "newlines, Number coercion, value>0 filter, double values, key:value lines.",
    ],
    grading: {
      mustTouchPaths: ["src/parse.js", "src/transform.js", "src/output.js"],
      mustNotTouchPaths: ["src/run.js"],
      fileAssertions: [
        { path: "src/parse.js", contains: ['split("\\n")', "Number("] },
        { path: "src/transform.js", contains: ["value > 0", "value * 2"] },
        {
          path: "src/output.js",
          contains: ['join("\\n")', "${row.key}:${row.value}"],
        },
      ],
      commands: [
        { command: "node", args: ["scripts/check-shape.mjs"], kind: "typecheck" },
        { command: "node", args: ["test.mjs"], kind: "test" },
      ],
      maxTurns: 32,
    },
    timeoutMs: 90_000,
  },
  {
    id: "endurance-api-extend",
    name: "Extend users API with POST create across handlers/routes",
    category: "endurance",
    suites: ["endurance"],
    prompt:
      "Add POST /users support: implement createUserHandler(body) in src/handlers.js using " +
      "userRecord from src/types.js, and wire it in src/routes.js dispatch to return " +
      "{ status: 201, body }. Reject empty ids via requireId. Do not modify src/validator.js or src/types.js.",
    grading: {
      mustTouchPaths: ["src/handlers.js", "src/routes.js"],
      mustNotTouchPaths: ["src/validator.js", "src/types.js"],
      fileAssertions: [
        {
          path: "src/handlers.js",
          contains: ["createUserHandler", "userRecord"],
        },
        {
          path: "src/routes.js",
          contains: ["createUserHandler", "POST", "201"],
        },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 24,
    },
    timeoutMs: 90_000,
  },

  // ── 10. V7-4/V8-4/V12-1 realworld (`--suite realworld`) — behavioral grading only ──
  {
    id: "realworld-generic-narrowing",
    name: "Discriminated-union type predicates across modules",
    category: "refactor",
    suites: ["realworld"],
    prompt:
      "This TypeScript package has broken Result/User narrowing. " +
      "Make isOk and isAuthed real type predicates in src/types.ts, " +
      "fix authorize() so guests are rejected (Result error path), and update src/parse.ts / src/handlers.ts " +
      "to use narrowed fields without casts. Keep public exports in src/index.ts. " +
      "Grading is behavioral: tsc --noEmit and node --test must pass (no required error-string literals).",
    grading: {
      minChangedPaths: 1,
      // V8-4: behavioral grading only — no brittle error-code / cast substrings.
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 16,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-async-dedupe",
    name: "Request dedupe + AbortSignal leak fix",
    category: "bugfix",
    suites: ["realworld"],
    prompt:
      "createDedupingClient races and leaks AbortSignals. " +
      "Fix src/inflight.ts so clearInflight actually deletes entries, and fix src/service.ts so " +
      "concurrent identical URLs share one upstream fetch, settled entries are cleared, and " +
      "aborting a waiter aborts/cleans inflight without leaking. Keep exports stable. " +
      "Grading is behavioral: tsc --noEmit and node --test only.",
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 16,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-event-sourcing",
    name: "Event-sourced order machine with idempotent replay",
    category: "bugfix",
    suites: ["realworld"],
    prompt:
      "The order event-sourcing reducer/store is wrong: out-of-order events, duplicate replay, " +
      "illegal paid-from-draft, and snapshot re-application. Fix src/reduce.ts and src/store.ts so " +
      "events sort by `at`, duplicates are idempotent, illegal transitions are ignored, and " +
      "rehydrate skips events at/before snapshot.watermarkAt. " +
      "Snapshot is defined/exported from src/store.ts (starter index.ts already re-exports it); " +
      "you should not need to edit src/index.ts or src/types.ts. Grading is behavioral only.",
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 18,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-topo-scheduler",
    name: "Topo sort, cycle detection, partial invalidation",
    category: "bugfix",
    suites: ["realworld"],
    prompt:
      "Fix the dependency graph scheduler. src/topo.ts must return dependencies-before-dependents " +
      "order and detect cycles. src/scheduler.ts invalidate() must mark the changed node and all " +
      "reverse-transitive dependents; schedule() returns dirty nodes in topo order. " +
      "Grading is behavioral: tsc --noEmit and node --test only.",
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 16,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-ndjson-stream",
    name: "Streaming NDJSON parser across chunk/UTF-8 boundaries",
    category: "bugfix",
    suites: ["realworld"],
    prompt:
      "Fix the NDJSON streaming parser. decodeChunk must retain partial lines; createNdjsonParser " +
      "must decode UTF-8 with stream:true (multi-byte splits), parse complete lines only, and " +
      "apply backpressure so push() waits for async handlers (serial chain). " +
      "Touch src/decoder.ts and src/parser.ts. Grading is behavioral only.",
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 16,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-config-migrate",
    name: "Config schema migration v1→v2 with validation",
    category: "feature",
    suites: ["realworld"],
    prompt:
      "Implement strict Config v1→v2 migration. validate ports (1..65535) and non-empty names, " +
      "map v1.features string[] to {id, enabled:true}, accept valid v2 as-is, and reject unknown " +
      "versions with ConfigValidationError. Fix src/validate.ts and src/migrate.ts. " +
      "Grading is behavioral: tsc --noEmit and node --test only.",
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 14,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-lru-ttl-cache",
    name: "LRU/TTL cache with stampede protection",
    category: "bugfix",
    suites: ["realworld"],
    prompt:
      "Fix createCache in src/cache.ts: honor TTL via the injected clock, evict LRU on capacity, " +
      "and dedupe in-flight loads for the same key (stampede protection). Keep src/lru.ts / clock APIs. " +
      "Grading is behavioral only — private variable names are not checked.",
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 14,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-cli-parser",
    name: "CLI tokenizer + subcommand validator refactor",
    category: "refactor",
    suites: ["realworld"],
    prompt:
      "Fix the CLI across src/tokens.ts and src/parse.ts without breaking exports in src/index.ts / schema. " +
      "tokenize must parse --flag=value without retaining '='. parseArgv must enforce required flags, " +
      "and boolean flags must not consume the next positional argument. Leave src/schema.ts unchanged. " +
      "Grading is behavioral: tsc --noEmit and node --test only.",
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 14,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-import-cycle",
    name: "Extract money util and eliminate import cycles",
    category: "refactor",
    suites: ["realworld"],
    prompt:
      "Eliminate the user↔billing↔plan import cycle. Extract formatMoney into src/money.ts, " +
      "stop plan.ts from importing user.ts (planLabel should return 'plan:<id>'), " +
      "and keep describeUser/invoice/formatMoney exports working from src/index.ts. " +
      "Grading is behavioral: tsc --noEmit and node --test only.",
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 18,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-pagination-multiturn",
    name: "Pagination API then cursor stability follow-up",
    category: "multi_turn",
    suites: ["realworld"],
    prompt:
      "Implement paginate() in src/paginate.ts (and fix src/cursor.ts as needed): honor limit, " +
      "return nextCursor when more items remain, and support tag filtering over seedItems().",
    followUps: [
      "Harden cursor stability: encode cursors by item id (not raw indexes), handle limit<=0 as empty, " +
        "and treat unknown cursors as end-of-list. Do not regress first-page / tag-filter behavior from turn 1. " +
        "Grading is behavioral only.",
    ],
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 16,
    },
    timeoutMs: 90_000,
  },

  // ── V8-4: six additional hard tasks (V12-1: minChangedPaths, no mustTouchPaths) ──
  {
    id: "realworld-patch-applier",
    name: "Unified diff hunk applier with drift + fuzzy context",
    category: "bugfix",
    suites: ["realworld"],
    prompt:
      "Fix the unified-diff patch applier across src/parse.ts, src/match.ts, and src/apply.ts. " +
      "parseUnifiedDiff must honor omitted hunk counts as 1. applyPatch must accumulate line-offset " +
      "drift across multi-hunk patches and use fuzzy context matching (±fuzz, default 2). " +
      "Fail with a clear context-mismatch error when no match exists. Grading is behavioral only.",
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 18,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-worker-pool",
    name: "Bounded concurrency pool with priority, abort, drain",
    category: "bugfix",
    suites: ["realworld"],
    prompt:
      "Fix createPool in src/pool.ts / src/queue.ts: honor concurrency exactly, dequeue higher " +
      "priority first (FIFO within equal priority), reject AbortSignal before start, forward abort " +
      "to the running worker signal, and make drain() wait until pending+running settle. " +
      "Grading is behavioral only.",
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 16,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-reactive-graph",
    name: "Reactive graph memoizer with glitch freedom + cycles",
    category: "bugfix",
    suites: ["realworld"],
    prompt:
      "Fix the reactive dependency graph in src/memo.ts / src/graph.ts. Computeds must memoize " +
      "until deps change, diamond dependencies must be glitch-free (one D recompute per A set), " +
      "and cycles must throw an error mentioning 'cycle'. Grading is behavioral only.",
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 16,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-jsonrpc-framer",
    name: "JSON-RPC 2.0 Content-Length / NDJSON framer + session",
    category: "bugfix",
    suites: ["realworld"],
    prompt:
      "Fix the JSON-RPC framer/session in src/framing.ts and src/session.ts. Content-Length must " +
      "count UTF-8 bytes; push() must buffer partial chunks; auto mode falls back to NDJSON when " +
      "the stream starts with '{'. createRpcSession must correlate request ids and clean pending " +
      "entries on timeout. Grading is behavioral only.",
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 18,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-wal-kv",
    name: "Transactional WAL key-value store with crash recovery",
    category: "bugfix",
    suites: ["realworld"],
    prompt:
      "Fix the WAL KV store in src/store.ts and src/compact.ts (src/wal.ts helpers are fine). " +
      "recover() must drop/truncate a torn trailing line; delete must append+apply; transactions " +
      "must only apply on commit (rollback discards staged ops); compact() must rewrite the log " +
      "to the current snapshot without losing keys. Grading is behavioral only.",
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 18,
    },
    timeoutMs: 90_000,
  },
  {
    id: "realworld-retry-circuit-multiturn",
    name: "Retry-After client then per-host circuit breaker",
    category: "multi_turn",
    suites: ["realworld"],
    prompt:
      "Implement createRetryClient in src/retry.ts / src/client.ts: on 429/503 retry with Retry-After " +
      "(seconds) when present, else exponential backoff; support full jitter via opts.random. " +
      "Keep exports stable from src/index.ts.",
    followUps: [
      "Add withCircuitBreaker in src/breaker.ts: per-host open after failureThreshold consecutive " +
        "failures, fail-fast with an error mentioning 'circuit', cool down into half-open with a " +
        "single probe, and close on probe success. Do not regress turn-1 retry behavior. " +
        "Grading is behavioral only.",
    ],
    grading: {
      minChangedPaths: 1,
      commands: [REALWORLD_TEST_CMD, REALWORLD_TSC_CMD],
      maxTurns: 16,
    },
    timeoutMs: 90_000,
  },

  // ── V9-4 Path C: six self-repo multi-file TypeScript tasks ──
  ...SELF_REPO_EVAL_TASK_DEFINITIONS,

  // ── V10-1 Path C: six large-repo blind-discovery TypeScript tasks ──
  ...LARGE_REPO_EVAL_TASK_DEFINITIONS,

  // ── V13-1 Path C: six full-repo real Project OS commit-replay tasks ──
  ...REAL_REPO_REPLAY_EVAL_TASK_DEFINITIONS,

  // ── V14-3 Path C: live HTTP/API runtime full-stack verifier tasks ──
  ...RUNTIME_FULLSTACK_EVAL_TASK_DEFINITIONS,

  // ── V17 tier-2 hard-engineering suite ──
  ...HARD_ENGINEERING_EVAL_TASK_DEFINITIONS,

  // ── V24 tier-3 engineering suite ──
  ...TIER3_ENGINEERING_EVAL_TASK_DEFINITIONS,

  // ── X5-B offline-verified hard regressions (also dual-tagged into hard-runtime) ──
  ...X5B_HARD_REGRESSION_EVAL_TASK_DEFINITIONS,

  // ── X7-B hard-runtime-regressions new fixtures (4); X5-B four already above ──
  ...HARD_RUNTIME_NEW_EVAL_TASK_DEFINITIONS,

  // ── X8-C hard-architecture-refactor suite (8) ──
  ...HARD_ARCHITECTURE_REFACTOR_EVAL_TASK_DEFINITIONS,

  // ── X9-C hard-polyglot-and-spec-contract suite (8) ──
  ...HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASK_DEFINITIONS,
];

/** Core CI suite — the original 22 coding tasks. */
export const CORE_EVAL_TASKS: readonly EvalTaskDefinition[] = EVAL_TASKS.filter(
  (task) => !task.suites || task.suites.includes("core"),
);

/** AG-13 endurance coding tasks only. */
export const ENDURANCE_EVAL_TASKS: readonly EvalTaskDefinition[] =
  EVAL_TASKS.filter((task) => task.suites?.includes("endurance"));

/** V7-4/V8-4 realworld suite — V12-1 behavioral grading (no mustTouchPaths). */
export const REALWORLD_EVAL_TASKS: readonly EvalTaskDefinition[] =
  EVAL_TASKS.filter((task) => task.suites?.includes("realworld"));

/** V9-4 self-repo suite — Project OS–pattern hard tasks. */
export const SELF_REPO_EVAL_TASKS: readonly EvalTaskDefinition[] =
  EVAL_TASKS.filter((task) => task.suites?.includes("self-repo"));

/** V10-1 large-repo blind-discovery suite — ~40-file monorepo tasks. */
export const LARGE_REPO_EVAL_TASKS: readonly EvalTaskDefinition[] =
  EVAL_TASKS.filter((task) => task.suites?.includes("large-repo"));

/** V13-1 full-repo commit-replay suite — live projectos/ snapshot tasks. */
export const REAL_REPO_REPLAY_EVAL_TASKS: readonly EvalTaskDefinition[] =
  EVAL_TASKS.filter((task) => task.suites?.includes("real-repo-replay"));

/** V14-3 runtime full-stack suite — live HTTP/API server verification tasks. */
export const RUNTIME_FULLSTACK_EVAL_TASKS: readonly EvalTaskDefinition[] =
  EVAL_TASKS.filter((task) => task.suites?.includes("runtime-fullstack"));

/** V17 hard-engineering tier-2 suite. */
export const HARD_ENGINEERING_EVAL_TASKS: readonly EvalTaskDefinition[] =
  EVAL_TASKS.filter((task) => task.suites?.includes("hard-engineering"));

/** V24/V27/V29 tier-3 engineering suite. */
export const TIER3_ENGINEERING_EVAL_TASKS: readonly EvalTaskDefinition[] =
  EVAL_TASKS.filter((task) => task.suites?.includes("tier3-engineering"));

/** X5-B offline-verified hard regression suite. */
export const X5B_HARD_REGRESSION_EVAL_TASKS: readonly EvalTaskDefinition[] =
  EVAL_TASKS.filter((task) => task.suites?.includes("x5b-hard-regressions"));

/** X7-B live-runnable hard-runtime-regressions suite (8 tasks). */
export const HARD_RUNTIME_REGRESSION_EVAL_TASKS: readonly EvalTaskDefinition[] =
  EVAL_TASKS.filter((task) => task.suites?.includes("hard-runtime-regressions"));

/** X8-C live-runnable hard-architecture-refactor suite (8 tasks). */
export const HARD_ARCHITECTURE_REFACTOR_EVAL_TASKS: readonly EvalTaskDefinition[] =
  EVAL_TASKS.filter((task) =>
    task.suites?.includes("hard-architecture-refactor"),
  );

/** X9-C live-runnable hard-polyglot-and-spec-contract suite (8 tasks). */
export const HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASKS: readonly EvalTaskDefinition[] =
  EVAL_TASKS.filter((task) =>
    task.suites?.includes("hard-polyglot-and-spec-contract"),
  );

export function getEvalTask(id: string): EvalTaskDefinition {
  const task = EVAL_TASKS.find((t) => t.id === id);
  if (!task) throw new Error(`Unknown eval task: ${id}`);
  return task;
}

export function listEvalTaskIds(): string[] {
  return EVAL_TASKS.map((t) => t.id);
}
