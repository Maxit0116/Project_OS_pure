/**
 * Milestone X9-D — Compact Clean-Context Verifier Packet Builder.
 *
 * Builds a token-bounded, clean-context verifier packet containing ONLY:
 *   (a) extracted task acceptance criteria & explicitly named target files
 *   (b) compact unified diff hunks (byte/line budget + source-over-lockfile
 *       prioritization)
 *   (c) structured pass/fail verification summary
 *
 * Plus deterministic static pre-checks (`VerifierPreflightReport`) that run
 * in <10ms with zero LLM tokens: untouched required files, out-of-scope
 * modifications, leftover conflict markers / debug artifacts.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { classifyDiffLayer } from "./semantic-diff-ci.js";
import { parseTestRunnerScore } from "./completion-and-checkpoint-guard.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const CLEAN_CONTEXT_VERIFIER_PACKET_VERSION = 1 as const;

/** Default soft budgets for the compact packet. */
export const DEFAULT_VERIFIER_DIFF_BYTE_BUDGET = 12_000;
export const DEFAULT_VERIFIER_DIFF_LINE_BUDGET = 240;
export const DEFAULT_VERIFIER_OUTPUT_BYTE_BUDGET = 4_000;

export type VerifierPreflightCode =
  | "untouched_required_file"
  | "out_of_scope_modification"
  | "conflict_marker"
  | "debug_artifact";

export type VerifierPreflightSeverity = "error" | "warning";

export interface VerifierPreflightFinding {
  code: VerifierPreflightCode;
  severity: VerifierPreflightSeverity;
  path?: string;
  message: string;
}

/**
 * Deterministic static pre-check report. Always uses zero LLM tokens and is
 * designed to complete in well under 10ms for typical agent diffs.
 */
export interface VerifierPreflightReport {
  ok: boolean;
  durationMs: number;
  findings: VerifierPreflightFinding[];
  requiredFiles: string[];
  allowedScope: string[];
  touchedFiles: string[];
  outOfScopeFiles: string[];
  /** Always 0 — preflight never calls a model. */
  llmTokensUsed: 0;
}

export interface VerificationCommandSummary {
  passed: boolean;
  exitCode?: number;
  passedCount?: number;
  failedCount?: number;
  /** Compact one-line / short multi-line summary (budgeted). */
  summary: string;
  /** Raw output may be truncated. */
  truncated: boolean;
}

export interface CompactVerifierPacket {
  schemaVersion: typeof CLEAN_CONTEXT_VERIFIER_PACKET_VERSION;
  acceptanceCriteria: string[];
  targetFiles: string[];
  compactDiff: string;
  diffTruncated: boolean;
  changedFiles: string[];
  prioritizedFiles: string[];
  omittedFiles: string[];
  verification: VerificationCommandSummary;
  preflight: VerifierPreflightReport;
  estimatedTokens: number;
  /** Ready-to-send clean-context user message body (no coding history). */
  packetText: string;
}

export interface BuildCompactVerifierPacketInput {
  taskPrompt: string;
  /** Unified `git diff` (vs base or checkpoint). */
  unifiedDiff: string;
  /** Optional explicit changed-file list; inferred from diff when omitted. */
  changedFiles?: readonly string[];
  /** Verification command stdout/stderr. */
  verificationOutput?: string;
  verificationExitCode?: number;
  /**
   * Allowed modification scope. When omitted, inferred from prompt-named
   * target files (plus their directories). Empty array = unconstrained.
   */
  allowedScope?: readonly string[];
  /** Soft byte budget for compactDiff (default 12_000). */
  diffByteBudget?: number;
  /** Soft line budget for compactDiff (default 240). */
  diffLineBudget?: number;
  /** Soft byte budget for verification summary raw tail (default 4_000). */
  outputByteBudget?: number;
  /**
   * Optional workspace root — enables conflict-marker / debug-artifact scans
   * against touched file contents on disk.
   */
  workspaceRoot?: string;
}

export interface CompactDiffHunkFile {
  path: string;
  headerLines: string[];
  hunkBlocks: string[][];
  priority: number;
  byteSize: number;
  lineCount: number;
  isLockfileOrGenerated: boolean;
}

// ---------------------------------------------------------------------------
// Token estimate
// ---------------------------------------------------------------------------

/** Prompt-cache friendly token estimate (chars/4). */
export function estimateVerifierPacketTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

// ---------------------------------------------------------------------------
// Prompt extraction
// ---------------------------------------------------------------------------

const PATH_LIKE_RE =
  /(?<![A-Za-z0-9_./-])((?:src|lib|app|tests?|scripts?|packages?|services?|projectos|[A-Za-z0-9_.-]+)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+)/gu;

const ACCEPTANCE_LINE_RE =
  /^\s*(?:[-*•]|\d+[.)])\s+(.+)$/u;

const ACCEPTANCE_SECTION_RE =
  /(?:acceptance\s+criteria|requirements?|must(?:\s+|-)?(?:do|have|ensure|pass)|definition of done|success\s+criteria)\s*:?\s*\n((?:\s*(?:[-*•]|\d+[.)]).+\n?)+)/iu;

/**
 * Extract explicit repo-relative file paths named in the task prompt.
 */
export function extractTargetFilesFromPrompt(taskPrompt: string): string[] {
  const found = new Set<string>();
  const text = taskPrompt ?? "";
  let match: RegExpExecArray | null;
  const re = new RegExp(PATH_LIKE_RE.source, PATH_LIKE_RE.flags);
  while ((match = re.exec(text)) !== null) {
    const rel = match[1]!.replace(/\\/gu, "/");
    if (rel.includes("node_modules") || rel.includes("..")) continue;
    found.add(rel);
  }
  return [...found].sort();
}

/**
 * Extract acceptance-criteria style bullet lines from the task prompt.
 * Falls back to imperative sentences mentioning must/should/ensure when no
 * explicit section is present.
 */
export function extractAcceptanceCriteria(taskPrompt: string): string[] {
  const text = (taskPrompt ?? "").replace(/\r\n/gu, "\n");
  const criteria: string[] = [];

  const section = ACCEPTANCE_SECTION_RE.exec(text);
  if (section?.[1]) {
    for (const line of section[1].split("\n")) {
      const m = ACCEPTANCE_LINE_RE.exec(line);
      if (m?.[1]) {
        const item = m[1].trim();
        if (item && !criteria.includes(item)) criteria.push(item);
      }
    }
  }

  if (criteria.length === 0) {
    for (const line of text.split("\n")) {
      const m = ACCEPTANCE_LINE_RE.exec(line);
      if (!m?.[1]) continue;
      const item = m[1].trim();
      if (
        /\b(?:must|should|ensure|verify|pass|fail|implement|add|fix|update|remove)\b/iu.test(
          item,
        ) &&
        !criteria.includes(item)
      ) {
        criteria.push(item);
      }
    }
  }

  // Cap to keep the packet compact.
  return criteria.slice(0, 24);
}

// ---------------------------------------------------------------------------
// Diff prioritization + compaction
// ---------------------------------------------------------------------------

const LOCKFILE_OR_GENERATED_RE =
  /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb|Cargo\.lock|go\.sum|composer\.lock|poetry\.lock|Pipfile\.lock|uv\.lock|flake\.lock|.*\.min\.[cm]?js|.*\.generated\.[cm]?[jt]sx?|dist\/|build\/|coverage\/|\.next\/|\.turbo\/)/u;

export function isLockfileOrGeneratedPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/gu, "/");
  if (LOCKFILE_OR_GENERATED_RE.test(normalized)) return true;
  const base = normalized.split("/").pop() ?? normalized;
  return /^(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb|Cargo\.lock|go\.sum)$/u.test(
    base,
  );
}

/**
 * Lower score = higher priority for inclusion in the compact packet.
 */
export function diffFilePriority(filePath: string): number {
  if (isLockfileOrGeneratedPath(filePath)) return 900;
  const layer = classifyDiffLayer(filePath);
  switch (layer) {
    case "core-logic":
      return 10;
    case "types-contracts":
      return 20;
    case "tests":
      return 30;
    case "config-build":
      return 60;
    case "docs":
      return 80;
    default:
      return 70;
  }
}

function parseDiffIntoFiles(unifiedDiff: string): CompactDiffHunkFile[] {
  const normalized = (unifiedDiff ?? "").replace(/\r\n/gu, "\n");
  if (!normalized.trim()) return [];

  const chunks = normalized.split(/^diff --git /mu).filter((p) => p.trim());
  const files: CompactDiffHunkFile[] = [];

  for (const chunk of chunks) {
    const lines = chunk.split("\n");
    const first = lines[0] ?? "";
    const pathMatch = first.match(/^a\/(.+?)\s+b\/(.+)$/u);
    let path = pathMatch?.[2] ?? pathMatch?.[1] ?? "";
    const headerLines: string[] = [`diff --git ${first}`.trimEnd()];
    const hunkBlocks: string[][] = [];
    let current: string[] | null = null;

    for (let i = 1; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (line.startsWith("--- ") || line.startsWith("+++ ")) {
        headerLines.push(line);
        if (line.startsWith("+++ ") && !line.includes("/dev/null")) {
          path = line.slice(4).trim().replace(/^b\//u, "") || path;
        }
        if (line.startsWith("--- ") && line.includes("/dev/null") === false) {
          // keep old path only when new is missing
          if (!path) path = line.slice(4).trim().replace(/^a\//u, "");
        }
        continue;
      }
      if (
        line.startsWith("new file mode") ||
        line.startsWith("deleted file mode") ||
        line.startsWith("index ") ||
        line.startsWith("similarity index") ||
        line.startsWith("rename from") ||
        line.startsWith("rename to") ||
        line.startsWith("old mode") ||
        line.startsWith("new mode")
      ) {
        headerLines.push(line);
        continue;
      }
      if (line.startsWith("@@")) {
        if (current) hunkBlocks.push(current);
        current = [line];
        continue;
      }
      if (current) {
        current.push(line);
      }
    }
    if (current) hunkBlocks.push(current);
    if (!path) continue;

    const body = [...headerLines, ...hunkBlocks.flat()].join("\n");
    files.push({
      path: path.replace(/\\/gu, "/"),
      headerLines,
      hunkBlocks,
      priority: diffFilePriority(path),
      byteSize: Buffer.byteLength(body, "utf8"),
      lineCount: body.split("\n").length,
      isLockfileOrGenerated: isLockfileOrGeneratedPath(path),
    });
  }

  // Fallback: raw diff without `diff --git` headers (still include something).
  if (files.length === 0 && normalized.trim()) {
    files.push({
      path: "(patch)",
      headerLines: [],
      hunkBlocks: [normalized.split("\n")],
      priority: 50,
      byteSize: Buffer.byteLength(normalized, "utf8"),
      lineCount: normalized.split("\n").length,
      isLockfileOrGenerated: false,
    });
  }

  return files;
}

export function listChangedFilesFromUnifiedDiff(unifiedDiff: string): string[] {
  return parseDiffIntoFiles(unifiedDiff)
    .map((f) => f.path)
    .filter((p) => p !== "(patch)")
    .sort();
}

/**
 * Compact a unified diff under byte/line budgets, preferring source files
 * over lockfiles / generated artifacts. Truncates mid-hunk only as a last
 * resort and appends an omission marker.
 */
export function compactUnifiedDiffHunks(
  unifiedDiff: string,
  options?: {
    byteBudget?: number;
    lineBudget?: number;
    preferPaths?: readonly string[];
  },
): {
  compactDiff: string;
  truncated: boolean;
  prioritizedFiles: string[];
  omittedFiles: string[];
} {
  const byteBudget = options?.byteBudget ?? DEFAULT_VERIFIER_DIFF_BYTE_BUDGET;
  const lineBudget = options?.lineBudget ?? DEFAULT_VERIFIER_DIFF_LINE_BUDGET;
  const prefer = new Set(
    (options?.preferPaths ?? []).map((p) => p.replace(/\\/gu, "/")),
  );

  const files = parseDiffIntoFiles(unifiedDiff);
  files.sort((a, b) => {
    const aBoost = prefer.has(a.path) ? -1000 : 0;
    const bBoost = prefer.has(b.path) ? -1000 : 0;
    return a.priority + aBoost - (b.priority + bBoost) || a.path.localeCompare(b.path);
  });

  const included: string[] = [];
  const omitted: string[] = [];
  const parts: string[] = [];
  let bytes = 0;
  let lines = 0;
  let truncated = false;

  for (const file of files) {
    const fileParts: string[] = [...file.headerLines];
    let fileBytes = Buffer.byteLength(fileParts.join("\n") + "\n", "utf8");
    let fileLines = fileParts.length;
    let includedAnyHunk = false;

    for (const hunk of file.hunkBlocks) {
      const hunkText = hunk.join("\n");
      const hunkBytes = Buffer.byteLength(hunkText, "utf8") + 1;
      const hunkLines = hunk.length;
      if (
        bytes + fileBytes + hunkBytes > byteBudget ||
        lines + fileLines + hunkLines > lineBudget
      ) {
        // Try to include a truncated hunk if nothing from this file yet and
        // we still have a tiny residual budget.
        const residualBytes = byteBudget - bytes - fileBytes;
        const residualLines = lineBudget - lines - fileLines;
        if (!includedAnyHunk && residualBytes > 80 && residualLines > 3) {
          const keepLines = Math.max(2, Math.min(hunk.length, residualLines - 1));
          let slice = hunk.slice(0, keepLines);
          let sliceText = slice.join("\n");
          while (
            Buffer.byteLength(sliceText, "utf8") > residualBytes - 40 &&
            slice.length > 2
          ) {
            slice = slice.slice(0, slice.length - 1);
            sliceText = slice.join("\n");
          }
          fileParts.push(sliceText);
          fileParts.push(
            `…[hunk truncated for verifier budget: ${hunk.length - slice.length} lines omitted]`,
          );
          includedAnyHunk = true;
          fileBytes = Buffer.byteLength(fileParts.join("\n") + "\n", "utf8");
          fileLines = fileParts.length;
          truncated = true;
        } else {
          truncated = true;
        }
        break;
      }
      fileParts.push(hunkText);
      fileBytes += hunkBytes;
      fileLines += hunkLines;
      includedAnyHunk = true;
    }

    if (!includedAnyHunk && file.hunkBlocks.length > 0) {
      omitted.push(file.path);
      truncated = true;
      continue;
    }

    const block = fileParts.join("\n");
    parts.push(block);
    bytes += Buffer.byteLength(block, "utf8") + (parts.length > 1 ? 1 : 0);
    lines += fileParts.length + (parts.length > 1 ? 1 : 0);
    included.push(file.path);
  }

  let compactDiff = parts.join("\n");
  if (omitted.length > 0) {
    const marker =
      `\n…[omitted ${omitted.length} lower-priority file(s) for verifier budget: ` +
      `${omitted.slice(0, 8).join(", ")}${omitted.length > 8 ? ", …" : ""}]`;
    if (
      Buffer.byteLength(compactDiff + marker, "utf8") <= byteBudget + 200
    ) {
      compactDiff += marker;
    }
    truncated = true;
  }

  return {
    compactDiff: compactDiff || "(empty diff)",
    truncated,
    prioritizedFiles: included,
    omittedFiles: omitted,
  };
}

// ---------------------------------------------------------------------------
// Verification summary
// ---------------------------------------------------------------------------

export function buildVerificationCommandSummary(input: {
  output?: string;
  exitCode?: number;
  byteBudget?: number;
}): VerificationCommandSummary {
  const budget = input.byteBudget ?? DEFAULT_VERIFIER_OUTPUT_BYTE_BUDGET;
  const raw = (input.output ?? "").replace(/\r\n/gu, "\n");
  const score = parseTestRunnerScore(raw);
  const exitCode = input.exitCode;
  let passed: boolean;
  if (typeof exitCode === "number") {
    passed = exitCode === 0;
  } else if (score) {
    passed = score.failed === 0;
  } else if (!raw.trim()) {
    passed = true;
  } else {
    passed =
      /\b(?:pass(?:ed|ing)?|ok|success)\b/iu.test(raw) &&
      !/\b(?:fail(?:ed|ing)?|error)\b/iu.test(raw);
  }

  const lines: string[] = [];
  if (typeof exitCode === "number") {
    lines.push(`exitCode=${exitCode} → ${passed ? "PASS" : "FAIL"}`);
  } else {
    lines.push(passed ? "PASS" : "FAIL");
  }
  if (score) {
    lines.push(`tests: ${score.passed} passed, ${score.failed} failed`);
  }

  let truncated = false;
  let tail = raw.trim();
  if (Buffer.byteLength(tail, "utf8") > budget) {
    // Keep the tail (failure details usually land at the end).
    let cut = tail;
    while (Buffer.byteLength(cut, "utf8") > budget && cut.length > 0) {
      cut = cut.slice(Math.floor(cut.length * 0.15));
    }
    tail = `…[truncated head]\n${cut}`;
    truncated = true;
  }
  if (tail) {
    lines.push("--- output ---");
    lines.push(tail);
  }

  return {
    passed,
    ...(typeof exitCode === "number" ? { exitCode } : {}),
    ...(score
      ? { passedCount: score.passed, failedCount: score.failed }
      : {}),
    summary: lines.join("\n"),
    truncated,
  };
}

// ---------------------------------------------------------------------------
// Preflight (deterministic, <10ms, 0 LLM tokens)
// ---------------------------------------------------------------------------

const CONFLICT_MARKER_RE =
  /^(<<<<<<< |>>>>>>> |=======$)/mu;

const DEBUG_ARTIFACT_RE =
  /\b(?:debugger;|console\.(?:log|debug|info|warn|error)\(|TODO\s*:\s*remove|FIXME\s*:\s*debug|<<<<<<< |>>>>>>> )/u;

function pathMatchesScope(path: string, scope: readonly string[]): boolean {
  if (scope.length === 0) return true;
  const normalized = path.replace(/\\/gu, "/");
  return scope.some((rule) => {
    const r = rule.replace(/\\/gu, "/").replace(/\/$/u, "");
    if (!r) return true;
    if (normalized === r) return true;
    if (normalized.startsWith(`${r}/`)) return true;
    // Allow directory rules like `src/` covering any child.
    if (r.endsWith("/*")) {
      const prefix = r.slice(0, -1);
      return normalized.startsWith(prefix);
    }
    // File basename mention: treat parent dir as soft scope.
    if (r.includes("/") && normalized.startsWith(r.split("/").slice(0, -1).join("/") + "/")) {
      // Only if the rule was a file path under the same directory — still
      // require exact file OR sibling under an explicit directory scope.
      return false;
    }
    return false;
  });
}

function inferAllowedScope(
  targetFiles: readonly string[],
  explicit?: readonly string[],
): string[] {
  if (explicit) {
    return [...new Set(explicit.map((p) => p.replace(/\\/gu, "/")))].sort();
  }
  // Soft scope = named targets + their parent directories.
  const scope = new Set<string>();
  for (const file of targetFiles) {
    const norm = file.replace(/\\/gu, "/");
    scope.add(norm);
    const parts = norm.split("/");
    if (parts.length > 1) {
      scope.add(parts.slice(0, -1).join("/"));
    }
  }
  return [...scope].sort();
}

/**
 * Deterministic static pre-checks. Designed for <10ms on typical diffs;
 * never invokes an LLM (`llmTokensUsed` is always 0).
 */
export function runVerifierPreflight(input: {
  taskPrompt: string;
  changedFiles: readonly string[];
  unifiedDiff?: string;
  allowedScope?: readonly string[];
  workspaceRoot?: string;
  /** Required files override (defaults to prompt-named targets). */
  requiredFiles?: readonly string[];
}): VerifierPreflightReport {
  const started = performance.now();
  const targetFiles =
    input.requiredFiles?.map((p) => p.replace(/\\/gu, "/")) ??
    extractTargetFilesFromPrompt(input.taskPrompt);
  const allowedScope = inferAllowedScope(targetFiles, input.allowedScope);
  const touched = [
    ...new Set(input.changedFiles.map((p) => p.replace(/\\/gu, "/"))),
  ].sort();
  const findings: VerifierPreflightFinding[] = [];

  // 1) Untouched required files named in the prompt.
  const untouched = targetFiles.filter((f) => !touched.includes(f));
  for (const path of untouched) {
    findings.push({
      code: "untouched_required_file",
      severity: "warning",
      path,
      message: `Prompt-named required file is unmodified: ${path}`,
    });
  }

  // 2) Unintended modifications outside allowed scope (only when scope known).
  const outOfScopeFiles: string[] = [];
  if (allowedScope.length > 0) {
    for (const path of touched) {
      if (pathMatchesScope(path, allowedScope)) continue;
      // Always allow test files that mirror a touched source scope.
      if (classifyDiffLayer(path) === "tests") continue;
      outOfScopeFiles.push(path);
      findings.push({
        code: "out_of_scope_modification",
        severity: "error",
        path,
        message: `Modified path is outside allowed scope: ${path}`,
      });
    }
  }

  // 3) Conflict markers / debug artifacts in the diff text and on-disk files.
  const diffText = input.unifiedDiff ?? "";
  if (CONFLICT_MARKER_RE.test(diffText)) {
    findings.push({
      code: "conflict_marker",
      severity: "error",
      message: "Unified diff contains unresolved git conflict markers",
    });
  }

  const root = input.workspaceRoot ? resolve(input.workspaceRoot) : null;
  for (const path of touched) {
    // Diff-level debug scan first (no I/O).
    if (DEBUG_ARTIFACT_RE.test(diffText) && diffText.includes(path)) {
      // Narrow: only flag when a +line near this file smells like debug.
      // Fall through to on-disk scan when workspace is available.
    }
    if (!root) continue;
    const abs = join(root, path);
    try {
      if (!existsSync(abs) || !statSync(abs).isFile()) continue;
      // Bound read for speed — first 256 KiB is enough for markers.
      const body = readFileSync(abs, "utf8").slice(0, 256 * 1024);
      if (CONFLICT_MARKER_RE.test(body)) {
        findings.push({
          code: "conflict_marker",
          severity: "error",
          path,
          message: `Unresolved conflict markers in ${path}`,
        });
      }
      if (
        /\bdebugger;/u.test(body) ||
        /\/\/\s*DEBUG\b/u.test(body) ||
        /\/\*\s*DEBUG\b/u.test(body)
      ) {
        findings.push({
          code: "debug_artifact",
          severity: "warning",
          path,
          message: `Leftover debug artifact in ${path}`,
        });
      }
    } catch {
      // ignore unreadable paths
    }
  }

  // Diff-only debug/conflict scan when no workspace root was provided.
  if (!root) {
    for (const line of diffText.split("\n")) {
      if (!line.startsWith("+") || line.startsWith("+++")) continue;
      if (/^(<<<<<<< |>>>>>>> )/u.test(line.slice(1)) || line === "+=======") {
        findings.push({
          code: "conflict_marker",
          severity: "error",
          message: "Added conflict marker line in diff",
        });
        break;
      }
    }
    for (const line of diffText.split("\n")) {
      if (!line.startsWith("+") || line.startsWith("+++")) continue;
      if (/\bdebugger;/u.test(line) || /\/\/\s*DEBUG\b/u.test(line)) {
        findings.push({
          code: "debug_artifact",
          severity: "warning",
          message: "Added debug artifact line in diff",
        });
        break;
      }
    }
  }

  const durationMs = performance.now() - started;
  const hasError = findings.some((f) => f.severity === "error");
  return {
    ok: !hasError,
    durationMs,
    findings,
    requiredFiles: targetFiles,
    allowedScope,
    touchedFiles: touched,
    outOfScopeFiles,
    llmTokensUsed: 0,
  };
}

// ---------------------------------------------------------------------------
// Packet builder
// ---------------------------------------------------------------------------

export function formatCompactVerifierPacketText(
  packet: Omit<CompactVerifierPacket, "packetText" | "estimatedTokens">,
): string {
  const lines: string[] = [
    "# Clean-context verifier packet",
    "",
    "## Acceptance criteria",
  ];
  if (packet.acceptanceCriteria.length === 0) {
    lines.push("(none extracted — judge against the full task prompt)");
  } else {
    for (const item of packet.acceptanceCriteria) {
      lines.push(`- ${item}`);
    }
  }
  lines.push("", "## Target files");
  if (packet.targetFiles.length === 0) {
    lines.push("(none explicitly named)");
  } else {
    for (const path of packet.targetFiles) {
      lines.push(`- ${path}`);
    }
  }
  lines.push(
    "",
    `## Compact unified diff${packet.diffTruncated ? " (truncated)" : ""}`,
    "```diff",
    packet.compactDiff.trim() || "(empty)",
    "```",
    "",
    "## Verification summary",
    packet.verification.summary,
    "",
    "## Preflight",
    `ok=${packet.preflight.ok} durationMs=${packet.preflight.durationMs.toFixed(3)} llmTokens=0`,
  );
  if (packet.preflight.findings.length === 0) {
    lines.push("(no findings)");
  } else {
    for (const finding of packet.preflight.findings) {
      lines.push(
        `- [${finding.severity}/${finding.code}] ${finding.message}`,
      );
    }
  }
  return lines.join("\n");
}

/**
 * Build a token-bounded clean-context verifier packet from task + diff +
 * verification output. Pure / deterministic aside from optional on-disk
 * preflight reads.
 */
export function buildCompactCleanContextVerifierPacket(
  input: BuildCompactVerifierPacketInput,
): CompactVerifierPacket {
  const acceptanceCriteria = extractAcceptanceCriteria(input.taskPrompt);
  const targetFiles = extractTargetFilesFromPrompt(input.taskPrompt);
  const changedFiles = [
    ...new Set(
      (input.changedFiles && input.changedFiles.length > 0
        ? [...input.changedFiles]
        : listChangedFilesFromUnifiedDiff(input.unifiedDiff)
      ).map((p) => p.replace(/\\/gu, "/")),
    ),
  ].sort();

  const compacted = compactUnifiedDiffHunks(input.unifiedDiff, {
    byteBudget: input.diffByteBudget,
    lineBudget: input.diffLineBudget,
    preferPaths: targetFiles,
  });

  const verification = buildVerificationCommandSummary({
    output: input.verificationOutput,
    exitCode: input.verificationExitCode,
    byteBudget: input.outputByteBudget,
  });

  const preflight = runVerifierPreflight({
    taskPrompt: input.taskPrompt,
    changedFiles,
    unifiedDiff: input.unifiedDiff,
    ...(input.allowedScope ? { allowedScope: input.allowedScope } : {}),
    ...(input.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
    requiredFiles: targetFiles,
  });

  const base = {
    schemaVersion: CLEAN_CONTEXT_VERIFIER_PACKET_VERSION,
    acceptanceCriteria,
    targetFiles,
    compactDiff: compacted.compactDiff,
    diffTruncated: compacted.truncated,
    changedFiles,
    prioritizedFiles: compacted.prioritizedFiles,
    omittedFiles: compacted.omittedFiles,
    verification,
    preflight,
  };
  const packetText = formatCompactVerifierPacketText(base);
  return {
    ...base,
    packetText,
    estimatedTokens: estimateVerifierPacketTokens(packetText),
  };
}
