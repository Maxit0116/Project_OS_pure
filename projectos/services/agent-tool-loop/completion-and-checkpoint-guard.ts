/**
 * X3-A — Immutable Golden Checkpoint helpers for AgentToolLoop.
 * X4-A — Pre-finish required-path gate against actual `git diff --name-only`.
 *
 * Complements the harness V30 CompletionAndCheckpointGuard without modifying
 * harness sources. When a canonical repo test exits 0, the live loop locks the
 * current git/file tree as an immutable Golden Checkpoint so automatic
 * dead-end rollback can only restore *to* that tree (never behind it).
 *
 * X4-A: at pre-finish, verify prompt-named required source paths against the
 * *actual* workspace diff (not in-memory edit counters that drift after
 * rollbacks / bash). Reject finish once with the exact missing path list.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  DeadEndRollbackCheckpoint,
  isCanonicalRepoTestCommand,
} from "./watchdog/dead-end-rollback.js";
import { looksLikeVerificationCommand } from "./watchdog/dead-end-circuit-breaker.js";
import {
  extractProtectedPathsFromPrompt,
  normalizeProtectedPath,
  resolveProtectedPaths,
} from "./protected-files.js";

export { isCanonicalRepoTestCommand };

/** Marker counted by eval telemetry for pre-finish gate triggers. */
export const PRE_FINISH_GATE_MARKER = "[PRE_FINISH_GATE]";

/** Reject this actual-diff required-path gate at most once per run. */
export const ACTUAL_DIFF_REQUIRED_PATH_MAX_REJECTIONS = 1;

const NOISE_DIR_RE =
  /(^|\/)(?:node_modules|dist|build|\.cache|\.vitest|coverage|\.next|\.turbo|eval-output|\.projectos)(\/|$)/i;
const NOISE_FILE_RE = /\.(?:tmp|log|map|tsbuildinfo)$/i;

/**
 * Lock (or refresh+lock) the Golden Checkpoint after a clean canonical test.
 * Returns the locked tree id, or null when rollback is disabled / capture fails.
 */
export function lockImmutableGoldenCheckpoint(
  rollback: DeadEndRollbackCheckpoint | null | undefined,
  workspaceRoot: string,
): string | null {
  if (!rollback || !rollback.isEnabled()) return null;
  return rollback.lockGoldenCheckpoint(workspaceRoot);
}

/**
 * True when this bash/verification observation may lock or refresh the Golden
 * Checkpoint (official test runners only — never ad-hoc probes).
 */
export function shouldLockGoldenFromCommand(command: string): boolean {
  return (
    isCanonicalRepoTestCommand(command) || looksLikeVerificationCommand(command)
  );
}

/**
 * Classify a shell command for rollback accounting.
 * - `canonical`: official test runner → may lock golden / count fail cycles
 * - `adhoc`: probes / one-liners → must never trigger rollback accounting
 */
export function classifyTestCommand(
  command: string,
): "canonical" | "adhoc" {
  return isCanonicalRepoTestCommand(command) ||
    looksLikeVerificationCommand(command)
    ? "canonical"
    : "adhoc";
}

function runGit(
  cwd: string,
  args: string[],
): { ok: boolean; stdout: string } {
  try {
    const result = spawnSync("git", args, {
      cwd,
      encoding: "utf8",
      timeout: 5_000,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    });
    return {
      ok: result.status === 0 && !result.error,
      stdout: String(result.stdout ?? "").replace(/\n$/, ""),
    };
  } catch {
    return { ok: false, stdout: "" };
  }
}

function isNoisePath(rel: string): boolean {
  const normalized = rel.replace(/\\/g, "/");
  if (!normalized || normalized.startsWith(".git/")) return true;
  if (NOISE_DIR_RE.test(normalized)) return true;
  if (NOISE_FILE_RE.test(normalized)) return true;
  return false;
}

function isSourceLikePath(rel: string): boolean {
  return /\.(?:[cm]?[jt]sx?|mjs|cjs|json|md|py|go|rs|java|kt|swift|css|scss|html|vue|svelte)$/i.test(
    rel,
  );
}

function expandUntrackedDir(workspaceRoot: string, relDir: string): string[] {
  const abs = join(workspaceRoot, relDir);
  if (!existsSync(abs)) return [];
  try {
    if (!statSync(abs).isDirectory()) {
      const rel = relDir.replace(/\/$/, "");
      return isNoisePath(rel) ? [] : [rel];
    }
  } catch {
    return [];
  }
  const out: string[] = [];
  const walk = (dirAbs: string, dirRel: string): void => {
    let entries: string[] = [];
    try {
      entries = readdirSync(dirAbs);
    } catch {
      return;
    }
    for (const name of entries) {
      if (name === "." || name === ".." || name === ".git") continue;
      if (
        name === "node_modules" ||
        name === "dist" ||
        name === "build" ||
        name === ".cache" ||
        name === ".vitest"
      ) {
        continue;
      }
      const childAbs = join(dirAbs, name);
      const childRel = dirRel ? `${dirRel}/${name}` : name;
      if (isNoisePath(childRel)) continue;
      try {
        const st = statSync(childAbs);
        if (st.isDirectory()) {
          walk(childAbs, childRel);
        } else if (st.isFile()) {
          out.push(childRel.replace(/\\/g, "/"));
        }
      } catch {
        // skip
      }
    }
  };
  walk(abs, relDir.replace(/\/$/, ""));
  return out;
}

/**
 * Actual workspace diff paths: `git diff --name-only HEAD` + staged +
 * non-ignored untracked files. Never consults in-memory edit counters.
 */
export function listActualWorkspaceDiffPaths(workspaceRoot: string): string[] {
  const root = resolve(workspaceRoot);
  const names = new Set<string>();
  const add = (rel: string): void => {
    const p = rel.replace(/\\/g, "/").trim();
    if (!p || isNoisePath(p)) return;
    names.add(p);
  };

  for (const args of [
    ["diff", "--name-only", "HEAD"],
    ["diff", "--name-only", "--cached"],
  ] as const) {
    const result = runGit(root, [...args]);
    if (!result.ok || !result.stdout) continue;
    for (const line of result.stdout.split("\n")) {
      if (line.trim()) add(line.trim());
    }
  }

  // Non-ignored untracked (respects .gitignore via --untracked-files=normal).
  const porcelain = runGit(root, [
    "status",
    "--porcelain",
    "--untracked-files=normal",
  ]);
  if (porcelain.ok && porcelain.stdout) {
    for (const line of porcelain.stdout.split("\n")) {
      if (!line.trim()) continue;
      // Only untracked / untracked-dir entries for the untracked half —
      // modified tracked files already covered by diff --name-only.
      if (!line.startsWith("??") && !line.startsWith("A ") && line[0] !== "A") {
        // Still include dirty tracked status letters as a safety net.
        let pathPart = line.slice(3);
        const rename = pathPart.indexOf(" -> ");
        if (rename >= 0) pathPart = pathPart.slice(rename + 4);
        const rel = pathPart.replace(/^"|"$/g, "").trim();
        if (rel.endsWith("/")) {
          for (const p of expandUntrackedDir(root, rel)) add(p);
        } else if (rel) {
          add(rel);
        }
        continue;
      }
      let pathPart = line.slice(3);
      const rel = pathPart.replace(/^"|"$/g, "").trim();
      if (rel.endsWith("/")) {
        for (const p of expandUntrackedDir(root, rel)) add(p);
      } else if (rel) {
        add(rel);
      }
    }
  }

  return [...names].sort();
}

/**
 * Extract prompt-named source paths (exist OR not — required creations count).
 * Unlike the harness helper, missing-on-disk paths are still returned so the
 * pre-finish gate can reject when the model never created them.
 *
 * X5-A: optional explicit `protectedPaths` are merged with prompt-extracted
 * forbidden paths and excluded from the required set.
 */
export function extractPromptNamedRequiredPaths(
  userPrompt: string,
  protectedPathsOverride?: readonly string[],
): string[] {
  const found = new Set<string>();
  const protectedPaths = new Set(
    resolveProtectedPaths({
      userPrompt,
      ...(protectedPathsOverride
        ? { protectedPaths: protectedPathsOverride }
        : {}),
    }).map((p) => normalizeProtectedPath(p)),
  );
  // Also keep raw prompt-extracted entries for basename matching.
  for (const p of extractProtectedPathsFromPrompt(userPrompt)) {
    protectedPaths.add(normalizeProtectedPath(p));
  }
  const add = (rel: string): void => {
    const p = rel.replace(/\\/g, "/").trim();
    if (!p || isNoisePath(p)) return;
    if (!isSourceLikePath(p)) return;
    // Paths the prompt / options forbid editing are not finish requirements.
    const norm = normalizeProtectedPath(p) || p;
    if (protectedPaths.has(norm)) return;
    const base = norm.includes("/") ? norm.slice(norm.lastIndexOf("/") + 1) : norm;
    if (![...protectedPaths].some((prot) => prot === norm || prot === base)) {
      found.add(norm);
    }
  };

  const rooted =
    /(?<![A-Za-z0-9_./-])((?:src|lib|app|tests?|scripts?|packages?|services?|projectos)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+)/g;
  let match: RegExpExecArray | null;
  while ((match = rooted.exec(userPrompt)) !== null) {
    add(match[1]!);
  }

  const bare =
    /(?<![A-Za-z0-9_./-])([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.[A-Za-z0-9]+)/g;
  while ((match = bare.exec(userPrompt)) !== null) {
    const rel = match[1]!;
    if (rel.includes("node_modules")) continue;
    add(rel);
  }

  return [...found].sort();
}

export function formatMissingRequiredPathsReject(
  missing: readonly string[],
): string {
  const listed = missing
    .slice(0, 8)
    .map((p) => `\`${p}\``)
    .join(", ");
  const extra =
    missing.length > 8 ? ` (+${missing.length - 8} more)` : "";
  return (
    `${PRE_FINISH_GATE_MARKER} Finish rejected: prompt-named source path(s) ` +
    `missing from actual git diff: ${listed}${extra}. ` +
    `Edit or create these files before finishing (in-memory edit counters are ` +
    `ignored — only \`git diff --name-only HEAD\` + non-ignored untracked count).`
  );
}

export interface ActualDiffRequiredPathRejection {
  reason: "prompt_named_missing_from_actual_diff";
  message: string;
  missing: string[];
}

export interface ActualDiffRequiredPathGateState {
  rejections: number;
}

export function createActualDiffRequiredPathGateState(): ActualDiffRequiredPathGateState {
  return { rejections: 0 };
}

/**
 * Pre-finish gate: prompt-named required source paths must appear in the
 * *actual* workspace diff. Rejects at most once per run.
 *
 * X5-A: also accepts explicit `protectedPaths` so caller-provided
 * mustNotTouchPaths never become finish requirements.
 */
export function evaluateActualDiffRequiredPathGate(input: {
  userPrompt: string;
  workspaceRoot: string;
  state: ActualDiffRequiredPathGateState;
  maxRejections?: number;
  isCodingTask?: boolean;
  protectedPaths?: readonly string[];
}): ActualDiffRequiredPathRejection | null {
  if (input.isCodingTask === false) return null;
  const max =
    input.maxRejections ?? ACTUAL_DIFF_REQUIRED_PATH_MAX_REJECTIONS;
  if (input.state.rejections >= max) return null;

  const named = extractPromptNamedRequiredPaths(
    input.userPrompt,
    input.protectedPaths,
  );
  if (named.length === 0) return null;

  const actual = new Set(listActualWorkspaceDiffPaths(input.workspaceRoot));
  // Exclude protected paths from the actual-diff membership check as well.
  const protectedSet = new Set(
    resolveProtectedPaths({
      userPrompt: input.userPrompt,
      ...(input.protectedPaths
        ? { protectedPaths: input.protectedPaths }
        : {}),
    }),
  );
  const missing = named.filter((p) => {
    if (protectedSet.has(p)) return false;
    return !actual.has(p);
  });
  if (missing.length === 0) return null;

  input.state.rejections += 1;
  return {
    reason: "prompt_named_missing_from_actual_diff",
    message: formatMissingRequiredPathsReject(missing),
    missing,
  };
}
