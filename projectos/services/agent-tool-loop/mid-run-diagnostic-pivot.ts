/**
 * X4-A — Mid-Run Diagnostic Pivot for clean-context recovery.
 *
 * When the model tunnels into consecutive failing bash test/check turns,
 * inject ONE compact structured pivot (≤250 tokens) directing it to step
 * back, inspect untouched sibling files, and stop repeating the same probe.
 * Hard-capped at 2 pivots per run.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { looksLikeVerificationCommand } from "./watchdog/dead-end-circuit-breaker.js";

/** Consecutive failing verification bash turns before the first pivot. */
export const MID_RUN_PIVOT_FAIL_STREAK = 4;
/** Turn floor for the late-run "still red, no new green" pivot. */
export const MID_RUN_PIVOT_TURN_FLOOR = 16;
/** Hard cap — never inflate tokens with endless pivots. */
export const MID_RUN_PIVOT_MAX_PER_RUN = 2;
/** Soft token budget (~4 chars/token). */
export const MID_RUN_PIVOT_MAX_CHARS = 250 * 4;

const ASSERTION_RE =
  /(?:AssertionError|assert(?:ion)?(?:\s+failed)?|Expected[:\s].+|received[:\s].+|FAIL(?:ED)?\s+[^\n]+|✗\s+[^\n]+|×\s+[^\n]+|not equal|deepStrictEqual)[^\n]{0,160}/i;

export interface MidRunDiagnosticPivotState {
  consecutiveFailingVerificationTurns: number;
  pivotsInjected: number;
  /** Turn of the last passing verification command (0 = never). */
  lastPassingVerificationTurn: number;
  /** Last failing verification output blob (for assertion extract). */
  lastFailingOutput: string;
}

export function createMidRunDiagnosticPivotState(): MidRunDiagnosticPivotState {
  return {
    consecutiveFailingVerificationTurns: 0,
    pivotsInjected: 0,
    lastPassingVerificationTurn: 0,
    lastFailingOutput: "",
  };
}

/** Broader than official runners — includes tsc / typecheck / build checks. */
export function looksLikeTestOrCheckCommand(command: string): boolean {
  if (looksLikeVerificationCommand(command)) return true;
  const c = command.toLowerCase();
  if (/(?:^|[\s"'`=])\/tmp\//.test(c)) return false;
  if (/(?:^|[\s])(?:-e|--eval)\b/.test(c)) return false;
  return (
    /\b(?:npx\s+|bunx\s+)?tsc\b/.test(c) ||
    /\btypecheck\b/.test(c) ||
    /\b(?:npm|pnpm|yarn|bun)\s+run\s+(?:typecheck|check|lint|build)\b/.test(
      c,
    ) ||
    /\bnode\s+--check\b/.test(c)
  );
}

export function observeMidRunBashVerification(input: {
  state: MidRunDiagnosticPivotState;
  command: string;
  ok: boolean;
  turn: number;
  output?: string;
}): void {
  if (!looksLikeTestOrCheckCommand(input.command)) {
    return;
  }
  if (input.ok) {
    input.state.consecutiveFailingVerificationTurns = 0;
    input.state.lastPassingVerificationTurn = input.turn;
    input.state.lastFailingOutput = "";
    return;
  }
  input.state.consecutiveFailingVerificationTurns += 1;
  const blob = (input.output ?? "").trim();
  if (blob) {
    input.state.lastFailingOutput = blob.slice(0, 4_000);
  }
}

/**
 * Reset the fail streak when a genuine source edit lands (model is trying a
 * new approach — don't pivot on the first post-edit failure).
 */
export function resetMidRunPivotStreakOnSourceEdit(
  state: MidRunDiagnosticPivotState,
): void {
  state.consecutiveFailingVerificationTurns = 0;
}

export function shouldInjectMidRunDiagnosticPivot(input: {
  state: MidRunDiagnosticPivotState;
  turn: number;
}): boolean {
  const { state, turn } = input;
  if (state.pivotsInjected >= MID_RUN_PIVOT_MAX_PER_RUN) return false;
  if (state.consecutiveFailingVerificationTurns >= MID_RUN_PIVOT_FAIL_STREAK) {
    return true;
  }
  // Late-run: still failing verification, no new passing checkpoint since
  // turn floor, and at least one recent failure observed.
  if (
    turn >= MID_RUN_PIVOT_TURN_FLOOR &&
    state.consecutiveFailingVerificationTurns >= 1 &&
    state.lastPassingVerificationTurn < MID_RUN_PIVOT_TURN_FLOOR &&
    state.lastFailingOutput.length > 0
  ) {
    return true;
  }
  return false;
}

function runGit(cwd: string, args: string[]): string {
  try {
    const result = spawnSync("git", args, {
      cwd,
      encoding: "utf8",
      timeout: 5_000,
      windowsHide: true,
      maxBuffer: 1 * 1024 * 1024,
    });
    if (result.status !== 0 || result.error) return "";
    return String(result.stdout ?? "").trimEnd();
  } catch {
    return "";
  }
}

export function extractSharpestFailingAssertion(output: string): string {
  const text = output.replace(/\r\n/g, "\n");
  const match = ASSERTION_RE.exec(text);
  if (match?.[0]) {
    return match[0].replace(/\s+/g, " ").trim().slice(0, 180);
  }
  // Fallback: first non-empty FAIL/Error line.
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^(?:FAIL|Error|error|AssertionError|Expected|Received)\b/i.test(trimmed)) {
      return trimmed.slice(0, 180);
    }
  }
  const first = text
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  return (first ?? "(no assertion captured)").slice(0, 180);
}

export function listUntouchedSrcSiblings(
  workspaceRoot: string,
  maxFiles = 8,
): string[] {
  const root = resolve(workspaceRoot);
  const srcDir = join(root, "src");
  if (!existsSync(srcDir)) return [];

  const dirty = new Set<string>();
  const porcelain = runGit(root, [
    "status",
    "--porcelain",
    "--untracked-files=normal",
  ]);
  for (const line of porcelain.split("\n")) {
    if (!line.trim()) continue;
    let pathPart = line.slice(3);
    const rename = pathPart.indexOf(" -> ");
    if (rename >= 0) pathPart = pathPart.slice(rename + 4);
    const rel = pathPart.replace(/^"|"$/g, "").trim().replace(/\\/g, "/");
    if (rel) dirty.add(rel);
  }
  const diff = runGit(root, ["diff", "--name-only", "HEAD"]);
  for (const line of diff.split("\n")) {
    const p = line.trim().replace(/\\/g, "/");
    if (p) dirty.add(p);
  }

  const siblings: string[] = [];
  const walk = (dirAbs: string, dirRel: string): void => {
    if (siblings.length >= maxFiles) return;
    let entries: string[] = [];
    try {
      entries = readdirSync(dirAbs);
    } catch {
      return;
    }
    entries.sort();
    for (const name of entries) {
      if (siblings.length >= maxFiles) return;
      if (name === "." || name === ".." || name.startsWith(".")) continue;
      const childAbs = join(dirAbs, name);
      const childRel = dirRel ? `${dirRel}/${name}` : name;
      try {
        const st = statSync(childAbs);
        if (st.isDirectory()) {
          if (
            name === "node_modules" ||
            name === "dist" ||
            name === "build" ||
            name === ".cache"
          ) {
            continue;
          }
          walk(childAbs, childRel);
          continue;
        }
        if (!st.isFile()) continue;
        if (!/\.(?:[cm]?[jt]sx?|mjs|cjs|py|go|rs)$/i.test(name)) continue;
        const normalized = childRel.replace(/\\/g, "/");
        if (dirty.has(normalized)) continue;
        siblings.push(normalized);
      } catch {
        // skip
      }
    }
  };
  walk(srcDir, "src");
  return siblings;
}

export function compactGitDiffStat(workspaceRoot: string): string {
  const stat = runGit(resolve(workspaceRoot), ["diff", "--stat", "HEAD"]);
  if (!stat.trim()) {
    const porcelain = runGit(resolve(workspaceRoot), [
      "status",
      "--porcelain",
      "--untracked-files=normal",
    ]);
    if (!porcelain.trim()) return "(clean tree — no diff yet)";
    return porcelain
      .split("\n")
      .filter(Boolean)
      .slice(0, 8)
      .join("; ");
  }
  // Keep the summary line(s) only — drop long file lists if huge.
  const lines = stat.split("\n").filter((l) => l.trim());
  if (lines.length <= 6) return lines.join(" | ");
  const summary = lines[lines.length - 1] ?? "";
  const head = lines.slice(0, 4).join(" | ");
  return `${head} | … | ${summary}`;
}

/**
 * Build the ≤250-token pivot message and mark the state as injected.
 */
export function buildMidRunDiagnosticPivotMessage(input: {
  state: MidRunDiagnosticPivotState;
  workspaceRoot: string;
}): string {
  const diffStat = compactGitDiffStat(input.workspaceRoot);
  const assertion = extractSharpestFailingAssertion(
    input.state.lastFailingOutput,
  );
  const untouched = listUntouchedSrcSiblings(input.workspaceRoot, 6);
  const untouchedLine =
    untouched.length > 0
      ? untouched.map((p) => `\`${p}\``).join(", ")
      : "(none under src/)";

  const body = [
    "[MID_RUN_DIAGNOSTIC_PIVOT] Step back — stop repeating the same failing bash probe.",
    `git diff --stat: ${diffStat}`,
    `Sharpest failing assertion: ${assertion}`,
    `Untouched src/ siblings to inspect: ${untouchedLine}`,
    "Check root cause in untouched files; change approach before re-running the same test.",
  ].join("\n");

  input.state.pivotsInjected += 1;
  // After injecting, require a fresh streak so we don't re-fire next turn.
  input.state.consecutiveFailingVerificationTurns = 0;

  if (body.length <= MID_RUN_PIVOT_MAX_CHARS) return body;
  return `${body.slice(0, MID_RUN_PIVOT_MAX_CHARS - 1)}…`;
}
