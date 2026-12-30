import type { EvalTaskDefinition } from "../types.js";

/**
 * 16 realistic end-to-end benchmark tasks across 6 categories.
 * Fixtures live under `fixtures/<id>/`; oracles under `expected/<id>/`.
 */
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
      maxTurns: 3,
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
      maxTurns: 3,
    },
  },
  {
    id: "bugfix-wrong-import",
    name: "Fix wrong cross-file import name",
    category: "bugfix",
    prompt:
      "src/app.js imports `addNumbers` but src/lib.js exports `add`. Fix the import so the app works.",
    grading: {
      mustTouchPaths: ["src/app.js"],
      mustNotTouchPaths: ["src/lib.js"],
      fileAssertions: [
        { path: "src/app.js", contains: ["add"], notContains: ["addNumbers"] },
      ],
      commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      maxTurns: 3,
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
      maxTurns: 4,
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
      maxTurns: 4,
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
      maxTurns: 4,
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
      maxTurns: 4,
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
      maxTurns: 5,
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
      maxTurns: 5,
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
      maxTurns: 5,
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
      maxTurns: 4,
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
      maxTurns: 4,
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
      maxTurns: 6,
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
      maxTurns: 6,
    },
  },

  // ── 6. General tool-use & structured output (2) ───────────────────────
  {
    id: "tool-extract-json",
    name: "Extract fields into structured JSON",
    category: "tool_use",
    prompt:
      "Read input.json and write output.json with { name, score } extracted from the nested payload.",
    grading: {
      mustTouchPaths: ["output.json"],
      mustNotTouchPaths: ["input.json"],
      fileAssertions: [
        { path: "output.json", contains: ['"name"', '"score"'] },
      ],
      requiredTools: ["read_file", "write_file"],
      commands: [{ command: "node", args: ["verify.mjs"], kind: "test" }],
      maxTurns: 4,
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
      maxTurns: 4,
    },
  },
];

export function getEvalTask(id: string): EvalTaskDefinition {
  const task = EVAL_TASKS.find((t) => t.id === id);
  if (!task) throw new Error(`Unknown eval task: ${id}`);
  return task;
}

export function listEvalTaskIds(): string[] {
  return EVAL_TASKS.map((t) => t.id);
}
