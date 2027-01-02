/**
 * X8-A — Hang-to-Critic Escalation.
 *
 * After `testHangKills >= 1`, consecutive non-mutating bash probe turns
 * without a source edit must escalate immediately to the Clean-Context
 * Mid-Run Root-Cause Critic (before wall-clock timeout). Keeps the system
 * prompt prefix byte-identical (`cachePrefixStable`).
 */

export const HANG_PROBE_ESCALATION_THRESHOLD = 2;

export interface HangToCriticState {
  /** Cumulative test/build hang kills observed this run. */
  testHangKills: number;
  /**
   * Consecutive non-mutating bash probe turns since the last source edit
   * after at least one hang kill. Reset on source edit.
   */
  consecutiveNonMutatingProbesAfterHang: number;
  /** True once hang-triggered critic escalation has fired this run. */
  hangCriticFired: boolean;
  /** Hung test/build command that triggered the kill (best-effort). */
  lastHangCommand: string;
  /** Stderr / timeout excerpt from the hang kill. */
  lastHangExcerpt: string;
  /** Workspace-relative source paths modified so far this run. */
  modifiedSourceFiles: string[];
}

export function createHangToCriticState(): HangToCriticState {
  return {
    testHangKills: 0,
    consecutiveNonMutatingProbesAfterHang: 0,
    hangCriticFired: false,
    lastHangCommand: "",
    lastHangExcerpt: "",
    modifiedSourceFiles: [],
  };
}

const SOURCE_FILE_RE =
  /\.(?:[cm]?[jt]sx?|mjs|cjs|json|md|py|go|rs)$/i;

export function isSourcePath(path: string): boolean {
  return SOURCE_FILE_RE.test(path.trim());
}

/**
 * True when a bash call looks like an ad-hoc debug / inspection probe rather
 * than a mutating edit. Empty / schema-invalid bash also counts as a probe.
 */
export function isNonMutatingBashProbe(input: {
  toolName: string;
  command?: string;
  ok: boolean;
  bashEditDetected?: boolean;
  mutatedFiles?: readonly string[];
  schemaValidationError?: boolean;
}): boolean {
  const lower = input.toolName.toLowerCase();
  if (lower !== "bash" && lower !== "run_shell" && lower !== "shell") {
    return false;
  }
  if (input.schemaValidationError === true) return false;
  if (input.bashEditDetected === true) return false;
  const mutated = (input.mutatedFiles ?? []).filter((p) => isSourcePath(p));
  if (mutated.length > 0) return false;
  return true;
}

export function noteHangKill(input: {
  state: HangToCriticState;
  command: string;
  excerpt: string;
  kills?: number;
}): void {
  const add = Math.max(1, Math.floor(input.kills ?? 1));
  input.state.testHangKills += add;
  if (input.command.trim()) {
    input.state.lastHangCommand = input.command.trim().slice(0, 400);
  }
  if (input.excerpt.trim()) {
    input.state.lastHangExcerpt = input.excerpt.trim().slice(0, 1_200);
  }
}

export function noteSourceEditForHangEscalation(input: {
  state: HangToCriticState;
  paths?: readonly string[];
}): void {
  input.state.consecutiveNonMutatingProbesAfterHang = 0;
  for (const path of input.paths ?? []) {
    const rel = path.trim().replace(/\\/g, "/").replace(/^\.\//u, "");
    if (!rel || !isSourcePath(rel)) continue;
    if (!input.state.modifiedSourceFiles.includes(rel)) {
      input.state.modifiedSourceFiles.push(rel);
    }
  }
}

export function noteNonMutatingBashProbe(input: {
  state: HangToCriticState;
}): void {
  if (input.state.testHangKills < 1) return;
  if (input.state.hangCriticFired) return;
  input.state.consecutiveNonMutatingProbesAfterHang += 1;
}

/**
 * Escalate when: hang kill seen, ≥2 consecutive non-mutating bash probes
 * since last source edit, and hang critic has not yet fired.
 * Independent of the oscillation / turn-floor critic gate.
 */
export function shouldEscalateHangToCleanContextCritic(input: {
  state: HangToCriticState;
  /** When the shared mid-run critic was already used for another reason. */
  cleanContextCriticUsed?: boolean;
  probeThreshold?: number;
}): boolean {
  if (input.state.hangCriticFired) return false;
  // Once-per-run critic budget is shared with the oscillation path.
  if (input.cleanContextCriticUsed === true) return false;
  if (input.state.testHangKills < 1) return false;
  const threshold = input.probeThreshold ?? HANG_PROBE_ESCALATION_THRESHOLD;
  return input.state.consecutiveNonMutatingProbesAfterHang >= threshold;
}

export function markHangCriticFired(state: HangToCriticState): void {
  state.hangCriticFired = true;
}

export function buildHangAntiPatterns(state: HangToCriticState): string[] {
  return [
    `Test/build hang kill ×${state.testHangKills}` +
      (state.lastHangCommand
        ? ` on \`${state.lastHangCommand.slice(0, 80)}\``
        : "") +
      ".",
    `Spun on ${state.consecutiveNonMutatingProbesAfterHang}+ non-mutating bash probes without editing source.`,
    "Need a deadlock/concurrency root-cause hypothesis before more probes.",
  ];
}

export function buildHangCriticFailingOutput(state: HangToCriticState): string {
  const parts = [
    state.lastHangCommand
      ? `Hung test/build command: ${state.lastHangCommand}`
      : "Hung test/build command: (unknown)",
    state.lastHangExcerpt
      ? `Hang / timeout excerpt:\n${state.lastHangExcerpt}`
      : "Hang / timeout excerpt: (none captured)",
  ];
  return parts.join("\n\n");
}
