/**
 * V5-4: Targeted test-impact selector.
 *
 * Maps changed workspace files → minimal impacted `*.test.*` / `*.spec.*`
 * via filename conventions + 1-hop / 2-hop reverse import graph, and returns
 * a ready-to-run vitest command for fast edit-fix loops.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, posix } from "node:path";

import { evaluateToolCall } from "../../harness/tool-policy.js";
import {
  assertWorkspaceRelative,
  normalizeWorkspaceRelative,
  walkWorkspaceFiles,
} from "../path-safety.js";
import { policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";

const SOURCE_EXT_RE = /\.(?:[cm]?[jt]sx?)$/iu;
const TEST_FILE_RE = /\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/iu;
const IMPORT_RE =
  /(?:(?:import|export)\s+(?:[^'"\n]*?\s+from\s+)?|import\s*\(|(?:^|[^\w.$])require\s*\()\s*['"]([^'"]+)['"]/gmu;
const MAX_HOPS = 2;
const MAX_SCAN_FILES = 8_000;

export interface SelectImpactedTestsInput {
  workspaceRoot: string;
  /** Workspace-relative changed paths. When omitted, uses `git diff --name-only`. */
  changedFiles?: readonly string[];
  /** Max reverse-import hops (default 2). */
  maxHops?: number;
  /** Optional git base ref for `git diff --name-only <base>`. */
  gitBase?: string;
}

export interface ImpactedTestReason {
  testPath: string;
  /** Why this test was selected. */
  reasons: readonly string[];
}

export interface SelectImpactedTestsResult {
  changedFiles: readonly string[];
  impactedTests: readonly string[];
  reasons: readonly ImpactedTestReason[];
  /** Ready-to-run vitest argv as a shell-friendly command string. */
  vitestCommand: string;
  /** Argv form: ["npx","vitest","run", ...tests]. */
  vitestArgv: readonly string[];
  /** True when no impacted tests were found (caller may fall back to full suite). */
  fallbackToFullSuite: boolean;
  fallbackReason?: string;
  scannedFiles: number;
  hopsUsed: number;
}

export function isTestPath(path: string): boolean {
  return TEST_FILE_RE.test(normalizeWorkspaceRelative(path));
}

export function isSourcePath(path: string): boolean {
  const normalized = normalizeWorkspaceRelative(path);
  return SOURCE_EXT_RE.test(normalized);
}

/** Co-located / convention candidates for an implementation file. */
export function conventionTestCandidates(sourcePath: string): string[] {
  const path = normalizeWorkspaceRelative(sourcePath);
  if (isTestPath(path) || !isSourcePath(path)) return [];
  const ext = extname(path);
  const stem = path.slice(0, path.length - ext.length);
  const baseName = posix.basename(stem);
  const dir = dirname(stem).replace(/\\/g, "/");
  const parent = dir === "." ? "" : dir;

  const suffixes = [".test.ts", ".test.tsx", ".test.js", ".test.jsx", ".spec.ts", ".spec.tsx", ".spec.js", ".spec.jsx"];
  const out: string[] = [];
  for (const suffix of suffixes) {
    out.push(`${stem}${suffix}`);
    if (parent) {
      out.push(posix.join(parent, `__tests__`, `${baseName}${suffix}`));
      out.push(posix.join("tests", parent, `${baseName}${suffix}`));
      out.push(posix.join("test", parent, `${baseName}${suffix}`));
    } else {
      out.push(posix.join("__tests__", `${baseName}${suffix}`));
      out.push(posix.join("tests", `${baseName}${suffix}`));
      out.push(posix.join("test", `${baseName}${suffix}`));
    }
  }
  return [...new Set(out)];
}

function extractLocalSpecifiers(source: string): string[] {
  const out: string[] = [];
  IMPORT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IMPORT_RE.exec(source)) !== null) {
    const specifier = match[1]?.trim();
    if (!specifier) continue;
    if (specifier.startsWith(".") || specifier.startsWith("/")) {
      out.push(specifier);
    }
  }
  return [...new Set(out)];
}

function moduleCandidates(base: string): string[] {
  const normalized = normalizeWorkspaceRelative(base);
  const result = [normalized];
  const extension = extname(normalized).toLowerCase();
  if (!extension) {
    for (const ext of [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".json"]) {
      result.push(`${normalized}${ext}`);
    }
    for (const ext of [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]) {
      result.push(`${normalized}/index${ext}`);
    }
  } else if ([".js", ".jsx", ".mjs", ".cjs"].includes(extension)) {
    const stem = normalized.slice(0, normalized.length - extension.length);
    result.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.mts`, `${stem}.cts`);
  }
  return result;
}

function resolveLocalImport(
  importerPath: string,
  specifier: string,
  allFiles: ReadonlySet<string>,
): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const base = posix.normalize(posix.join(posix.dirname(importerPath), specifier));
  for (const candidate of moduleCandidates(base)) {
    if (allFiles.has(candidate)) return candidate;
  }
  return undefined;
}

export interface ImportGraphSnapshot {
  allFiles: readonly string[];
  sourceFiles: readonly string[];
  testFiles: readonly string[];
  /** dependency → direct importers */
  reverse: ReadonlyMap<string, ReadonlySet<string>>;
}

export function buildLenientImportGraph(workspaceRoot: string): ImportGraphSnapshot {
  const allFiles = walkWorkspaceFiles({
    workspaceRoot,
    maxEntries: MAX_SCAN_FILES,
  }).map((p) => normalizeWorkspaceRelative(p));
  const fileSet = new Set(allFiles);
  const sourceFiles = allFiles.filter(isSourcePath);
  const testFiles = sourceFiles.filter(isTestPath);
  const reverse = new Map<string, Set<string>>();

  for (const importerPath of sourceFiles) {
    let source: string;
    try {
      source = readFileSync(join(workspaceRoot, importerPath), "utf8");
    } catch {
      continue;
    }
    let specifiers: string[];
    try {
      specifiers = extractLocalSpecifiers(source);
    } catch {
      continue;
    }
    for (const specifier of specifiers) {
      const dependency = resolveLocalImport(importerPath, specifier, fileSet);
      if (!dependency) continue;
      const importers = reverse.get(dependency) ?? new Set<string>();
      importers.add(importerPath);
      reverse.set(dependency, importers);
    }
  }

  return { allFiles, sourceFiles, testFiles, reverse };
}

function reverseReachableWithinHops(
  reverse: ReadonlyMap<string, ReadonlySet<string>>,
  start: string,
  maxHops: number,
): Map<string, number> {
  const distances = new Map<string, number>();
  const queue: Array<{ path: string; distance: number }> = [
    { path: start, distance: 0 },
  ];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.distance > 0) {
      if (distances.has(current.path)) continue;
      distances.set(current.path, current.distance);
    }
    if (current.distance >= maxHops) continue;
    for (const importer of reverse.get(current.path) ?? []) {
      if (importer === start) continue;
      if (distances.has(importer)) continue;
      queue.push({ path: importer, distance: current.distance + 1 });
    }
  }
  return distances;
}

export function listChangedFilesFromGit(
  workspaceRoot: string,
  gitBase?: string,
): string[] {
  const args = gitBase
    ? ["diff", "--name-only", gitBase]
    : ["diff", "--name-only"];
  try {
    const stdout = execFileSync("git", args, {
      cwd: workspaceRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 15_000,
    });
    const staged = execFileSync("git", ["diff", "--name-only", "--cached"], {
      cwd: workspaceRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 15_000,
    });
    const untracked = execFileSync(
      "git",
      ["ls-files", "--others", "--exclude-standard"],
      {
        cwd: workspaceRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 15_000,
      },
    );
    const paths = [...stdout.split("\n"), ...staged.split("\n"), ...untracked.split("\n")]
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => normalizeWorkspaceRelative(line));
    return [...new Set(paths)].sort();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to list changed files via git: ${message}`);
  }
}

function buildVitestArgv(tests: readonly string[]): string[] {
  if (tests.length === 0) {
    return ["npx", "vitest", "run"];
  }
  return ["npx", "vitest", "run", ...tests];
}

function shellQuote(arg: string): string {
  if (/^[A-Za-z0-9_./:@=-]+$/u.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function selectImpactedTests(
  input: SelectImpactedTestsInput,
): SelectImpactedTestsResult {
  const hopsUsed = Math.max(1, Math.min(input.maxHops ?? MAX_HOPS, 4));
  const changedFiles = (
    input.changedFiles && input.changedFiles.length > 0
      ? input.changedFiles.map((p) => {
          try {
            return assertWorkspaceRelative(p);
          } catch {
            return normalizeWorkspaceRelative(p);
          }
        })
      : listChangedFilesFromGit(input.workspaceRoot, input.gitBase)
  ).filter(Boolean);

  const uniqueChanged = [...new Set(changedFiles)].sort();
  const graph = buildLenientImportGraph(input.workspaceRoot);
  const existing = new Set(graph.allFiles);
  const reasonMap = new Map<string, string[]>();

  const fileExists = (rel: string): boolean =>
    existing.has(rel) || existsSync(join(input.workspaceRoot, rel));

  const addReason = (testPath: string, reason: string): void => {
    if (!fileExists(testPath)) return;
    if (!isTestPath(testPath)) return;
    const list = reasonMap.get(testPath) ?? [];
    if (!list.includes(reason)) list.push(reason);
    reasonMap.set(testPath, list);
  };

  for (const changed of uniqueChanged) {
    if (isTestPath(changed)) {
      addReason(changed, `changed test file`);
    }

    for (const candidate of conventionTestCandidates(changed)) {
      if (fileExists(candidate)) {
        addReason(candidate, `co-located convention for ${changed}`);
      }
    }

    if (!isSourcePath(changed)) continue;

    const reachable = reverseReachableWithinHops(
      graph.reverse,
      changed,
      hopsUsed,
    );
    for (const [importer, distance] of reachable) {
      if (!isTestPath(importer)) continue;
      addReason(
        importer,
        `${distance}-hop reverse import from ${changed}`,
      );
    }
  }

  const impactedTests = [...reasonMap.keys()].sort();
  const reasons: ImpactedTestReason[] = impactedTests.map((testPath) => ({
    testPath,
    reasons: reasonMap.get(testPath) ?? [],
  }));

  const vitestArgv = buildVitestArgv(impactedTests);
  const vitestCommand = vitestArgv.map(shellQuote).join(" ");
  const fallbackToFullSuite = impactedTests.length === 0;
  const fallbackReason = fallbackToFullSuite
    ? uniqueChanged.length === 0
      ? "No changed files provided and git diff was empty"
      : "No co-located or reverse-import test files mapped to the changed set"
    : undefined;

  return {
    changedFiles: uniqueChanged,
    impactedTests,
    reasons,
    vitestCommand,
    vitestArgv,
    fallbackToFullSuite,
    ...(fallbackReason ? { fallbackReason } : {}),
    scannedFiles: graph.sourceFiles.length,
    hopsUsed,
  };
}

export const selectImpactedTestsTool: AgentToolDefinition = {
  name: "select_impacted_tests",
  description:
    "Select the minimal set of impacted Vitest files for recent edits using " +
    "filename conventions plus a 1–2 hop reverse import graph. Prefer this " +
    "before a full-suite run_diagnostics / vitest. Returns impacted test " +
    "paths and a ready-to-run `npx vitest run …` command. When no mapping is " +
    "found, reports fallbackToFullSuite=true.",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      paths: {
        type: "array",
        items: { type: "string" },
        description:
          "Workspace-relative changed files. Omit to use `git diff --name-only` " +
          "(plus staged + untracked).",
      },
      maxHops: {
        type: "integer",
        minimum: 1,
        maximum: 4,
        description: "Reverse-import hop depth (default 2)",
      },
      gitBase: {
        type: "string",
        description:
          "Optional git base ref for `git diff --name-only <base>` when paths omitted",
      },
    },
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const decision = evaluateToolCall(
      { tool: "list_files" },
      ctx.policy,
      { rules: ctx.permissionRules },
    );
    if (decision.decision !== "allow") {
      return {
        ok: false,
        isError: true,
        content: policyErrorContent(decision),
        data: { decision: decision.decision, reason: decision.reason },
      };
    }

    const paths = Array.isArray(args.paths)
      ? args.paths.filter((item): item is string => typeof item === "string")
      : undefined;
    const maxHops =
      typeof args.maxHops === "number" && Number.isFinite(args.maxHops)
        ? Math.trunc(args.maxHops)
        : undefined;
    const gitBase =
      typeof args.gitBase === "string" && args.gitBase.trim()
        ? args.gitBase.trim()
        : undefined;

    try {
      const result = selectImpactedTests({
        workspaceRoot: ctx.workspaceRoot,
        ...(paths && paths.length > 0 ? { changedFiles: paths } : {}),
        ...(maxHops !== undefined ? { maxHops } : {}),
        ...(gitBase ? { gitBase } : {}),
      });

      const summaryLines = [
        `Changed files: ${result.changedFiles.length}`,
        `Impacted tests: ${result.impactedTests.length}`,
        `Hops: ${result.hopsUsed}`,
        `Command: ${result.vitestCommand}`,
      ];
      if (result.fallbackToFullSuite) {
        summaryLines.push(
          `Fallback: ${result.fallbackReason ?? "no impacted tests"}`,
        );
      } else {
        for (const item of result.reasons.slice(0, 40)) {
          summaryLines.push(
            `- ${item.testPath}: ${item.reasons.join("; ")}`,
          );
        }
      }

      return {
        ok: true,
        content: summaryLines.join("\n"),
        data: {
          changedFiles: [...result.changedFiles],
          impactedTests: [...result.impactedTests],
          reasons: result.reasons.map((r) => ({
            testPath: r.testPath,
            reasons: [...r.reasons],
          })),
          vitestCommand: result.vitestCommand,
          vitestArgv: [...result.vitestArgv],
          fallbackToFullSuite: result.fallbackToFullSuite,
          ...(result.fallbackReason
            ? { fallbackReason: result.fallbackReason }
            : {}),
          scannedFiles: result.scannedFiles,
          hopsUsed: result.hopsUsed,
        },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        isError: true,
        content: `select_impacted_tests failed: ${message}`,
      };
    }
  },
};
