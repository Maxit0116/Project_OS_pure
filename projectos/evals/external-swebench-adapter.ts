/**
 * X10-D (#8) — External SWE-bench / Terminal-Bench task adapter scaffold.
 *
 * Loads standard SWE-bench JSON / JSONL instance records into Project OS
 * Pure's {@link EvalTaskDefinition} schema. Offline unit tests use synthetic
 * records — no external network is required in CI.
 */

import { readFileSync } from "node:fs";

import type {
  EvalCategory,
  EvalCommandSpec,
  EvalGradingSpec,
  EvalTaskDefinition,
  EvalTaskSuite,
} from "./types.js";

/** Canonical SWE-bench instance fields we care about. */
export type SweBenchInstanceRecord = {
  instance_id: string;
  repo: string;
  base_commit: string;
  problem_statement: string;
  /** Unified diff applied to expose failing tests (optional in some forks). */
  test_patch?: string;
  /** JSON array or newline-/comma-separated test ids that must flip fail→pass. */
  FAIL_TO_PASS?: string | readonly string[];
  /** JSON array or newline-/comma-separated test ids that must stay green. */
  PASS_TO_PASS?: string | readonly string[];
  /** Optional patch that solves the instance (oracle / gold). */
  patch?: string;
  version?: string;
  /** Catch-all for forward-compatible SWE-bench forks / Terminal-Bench extras. */
  [key: string]: unknown;
};

export type SweBenchAdapterOptions = {
  /**
   * Suite tag applied to every converted task (default
   * `"hard-engineering"` so CLI suite filters remain valid without expanding
   * {@link EvalTaskSuite} — callers may override).
   */
  suite?: EvalTaskSuite;
  /** Override category (default `bugfix`). */
  category?: EvalCategory;
  /** Prefix for generated task ids (default `swebench:`). */
  idPrefix?: string;
  /** Default maxTurns grading budget. */
  maxTurns?: number;
  /** Optional per-task timeout. */
  timeoutMs?: number;
  /**
   * When true, synthesize a minimal `commands` grading entry that lists
   * FAIL_TO_PASS ids in the prompt-facing notes (offline-safe; no pytest
   * invocation is wired — live runners still own execution).
   */
  includeTestCommandHints?: boolean;
};

export type SweBenchLoadResult = {
  instances: SweBenchInstanceRecord[];
  tasks: EvalTaskDefinition[];
  /** Parse diagnostics (skipped / invalid rows). */
  diagnostics: readonly string[];
};

function asStringArray(value: unknown): string[] {
  if (value == null) return [];
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item.trim() : String(item)))
      .filter(Boolean);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    // Prefer JSON array payloads that SWE-bench often embeds as strings.
    if (trimmed.startsWith("[")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return asStringArray(parsed);
      } catch {
        // fall through to delimiter split
      }
    }
    return trimmed
      .split(/[\n,]/u)
      .map((part) => part.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Type guard for a SWE-bench-like instance record.
 */
export function isSweBenchInstanceRecord(
  value: unknown,
): value is SweBenchInstanceRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const row = value as Record<string, unknown>;
  return (
    typeof row.instance_id === "string" &&
    row.instance_id.trim().length > 0 &&
    typeof row.repo === "string" &&
    typeof row.base_commit === "string" &&
    typeof row.problem_statement === "string"
  );
}

/**
 * Parse a SWE-bench JSON array document or JSONL blob into instance records.
 * Invalid rows are skipped and reported in `diagnostics`.
 */
export function parseSweBenchRecords(
  raw: string,
): { instances: SweBenchInstanceRecord[]; diagnostics: string[] } {
  const diagnostics: string[] = [];
  const trimmed = raw.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return { instances: [], diagnostics: ["empty input"] };

  // JSON array document.
  if (trimmed.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { instances: [], diagnostics: [`JSON parse error: ${message}`] };
    }
    if (!Array.isArray(parsed)) {
      return { instances: [], diagnostics: ["expected a JSON array"] };
    }
    const instances: SweBenchInstanceRecord[] = [];
    parsed.forEach((row, index) => {
      if (isSweBenchInstanceRecord(row)) {
        instances.push(row);
      } else {
        diagnostics.push(`skip index ${index}: missing required SWE-bench fields`);
      }
    });
    return { instances, diagnostics };
  }

  // Single JSON object.
  if (trimmed.startsWith("{") && !trimmed.includes("\n{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isSweBenchInstanceRecord(parsed)) {
        return { instances: [parsed], diagnostics };
      }
      return {
        instances: [],
        diagnostics: ["JSON object missing required SWE-bench fields"],
      };
    } catch {
      // Fall through to JSONL parsing (multi-line pretty object is rare).
    }
  }

  // JSONL — one instance per non-empty line.
  const instances: SweBenchInstanceRecord[] = [];
  const lines = trimmed.split(/\r?\n/u);
  lines.forEach((line, index) => {
    const text = line.trim();
    if (!text) return;
    try {
      const parsed: unknown = JSON.parse(text);
      if (isSweBenchInstanceRecord(parsed)) {
        instances.push(parsed);
      } else {
        diagnostics.push(
          `skip line ${index + 1}: missing required SWE-bench fields`,
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      diagnostics.push(`skip line ${index + 1}: ${message}`);
    }
  });
  return { instances, diagnostics };
}

/**
 * Load SWE-bench records from a local JSON / JSONL file (offline).
 */
export function loadSweBenchRecordsFromFile(filePath: string): {
  instances: SweBenchInstanceRecord[];
  diagnostics: string[];
} {
  const raw = readFileSync(filePath, "utf8");
  return parseSweBenchRecords(raw);
}

function buildPrompt(instance: SweBenchInstanceRecord): string {
  const failToPass = asStringArray(instance.FAIL_TO_PASS);
  const passToPass = asStringArray(instance.PASS_TO_PASS);
  const lines: string[] = [
    `SWE-bench instance \`${instance.instance_id}\` (\`${instance.repo}\` @ \`${instance.base_commit}\`).`,
    "",
    instance.problem_statement.trim(),
  ];
  if (failToPass.length > 0) {
    lines.push("", "FAIL_TO_PASS (must become green):");
    for (const id of failToPass) lines.push(`- ${id}`);
  }
  if (passToPass.length > 0) {
    lines.push("", "PASS_TO_PASS (must stay green):");
    for (const id of passToPass.slice(0, 40)) lines.push(`- ${id}`);
    if (passToPass.length > 40) {
      lines.push(`- … (${passToPass.length - 40} more)`);
    }
  }
  if (instance.test_patch?.trim()) {
    lines.push(
      "",
      "A test_patch is provided with the instance (applied by the harness before solving).",
    );
  }
  return lines.join("\n");
}

function buildGrading(
  instance: SweBenchInstanceRecord,
  options: SweBenchAdapterOptions,
): EvalGradingSpec {
  const failToPass = asStringArray(instance.FAIL_TO_PASS);
  const commands: EvalCommandSpec[] = [];
  if (options.includeTestCommandHints && failToPass.length > 0) {
    // Offline-safe hint only — live SWE-bench runners replace this with the
    // real pytest / repo test invocation. Using `other` avoids false
    // test_regression classifications when the hint command is not executed.
    commands.push({
      command: "echo",
      args: [`SWE-bench FAIL_TO_PASS: ${failToPass.join(",")}`],
      kind: "other",
      timeoutMs: 5_000,
    });
  }
  return {
    maxTurns: options.maxTurns ?? 32,
    minChangedPaths: 1,
    ...(commands.length > 0 ? { commands } : {}),
  };
}

/**
 * Convert one SWE-bench instance into a Project OS Pure eval task definition.
 */
export function sweBenchInstanceToEvalTask(
  instance: SweBenchInstanceRecord,
  options: SweBenchAdapterOptions = {},
): EvalTaskDefinition {
  if (!isSweBenchInstanceRecord(instance)) {
    throw new Error("Invalid SWE-bench instance record");
  }
  const idPrefix = options.idPrefix ?? "swebench:";
  const suite = options.suite ?? "hard-engineering";
  const category = options.category ?? "bugfix";
  const task: EvalTaskDefinition = {
    id: `${idPrefix}${instance.instance_id}`,
    name: `SWE-bench ${instance.instance_id}`,
    category,
    suites: [suite],
    prompt: buildPrompt(instance),
    // Fixture/expected overlays are not shipped with the adapter scaffold —
    // live SWE-bench materialization is a follow-up milestone. Placeholder
    // ids keep the schema valid for offline parsing tests.
    fixtureId: `swebench-placeholder`,
    expectedId: `swebench-placeholder`,
    grading: buildGrading(instance, options),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  };
  return task;
}

/**
 * Parse + convert a SWE-bench JSON / JSONL document into eval tasks.
 */
export function adaptSweBenchDocument(
  raw: string,
  options: SweBenchAdapterOptions = {},
): SweBenchLoadResult {
  const { instances, diagnostics } = parseSweBenchRecords(raw);
  const tasks = instances.map((instance) =>
    sweBenchInstanceToEvalTask(instance, options),
  );
  return { instances, tasks, diagnostics };
}

/**
 * Load a local SWE-bench JSON / JSONL file and convert to eval tasks.
 */
export function adaptSweBenchFile(
  filePath: string,
  options: SweBenchAdapterOptions = {},
): SweBenchLoadResult {
  const raw = readFileSync(filePath, "utf8");
  return adaptSweBenchDocument(raw, options);
}
