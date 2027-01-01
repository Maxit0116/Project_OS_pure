/**
 * Milestone X13-B — Live AgentToolLoop path security glue
 *
 * Wires DestructiveCommandGuard, SecretRedactionMiddleware, and AuditTrail
 * onto the live bash / run_shell / trajectory path. Best-effort audit writes
 * never fail a run. Destructive classification is ON by default; set
 * PROJECTOS_DESTRUCTIVE_COMMAND_GUARD=0 to opt out.
 */

import { join, resolve } from "node:path";

import {
  classifyDestructiveCommand,
  type ClassifyDestructiveCommandInput,
  type DestructiveCommandVerdict,
} from "./destructive-command-guard.js";
import { createAuditTrail } from "./audit-trail.js";
import type { AuditTrailActionType, AuditTrailRecord } from "./audit-trail.js";
import {
  createSecretRedactionMiddleware,
  getSharedSecretRedactionMiddleware,
  type SecretRedactionMiddleware,
} from "./secret-redaction-middleware.js";

const workspaceRedactors = new Map<string, SecretRedactionMiddleware>();

/**
 * Live-path destructive guard defaults to ON.
 * Explicit `flag === false` or env `0|false|off|no` disables it.
 * Explicit `flag === true` or env `1|true|on|yes` enables it.
 */
export function isLiveDestructiveCommandGuardEnabled(
  flag?: boolean,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (flag === true) return true;
  if (flag === false) return false;
  const raw = env.PROJECTOS_DESTRUCTIVE_COMMAND_GUARD?.trim().toLowerCase();
  if (!raw) return true;
  if (raw === "0" || raw === "false" || raw === "off" || raw === "no") {
    return false;
  }
  if (raw === "1" || raw === "true" || raw === "on" || raw === "yes") {
    return true;
  }
  return true;
}

export interface LiveDestructiveEnforcement {
  blocked: boolean;
  verdict: DestructiveCommandVerdict;
  /**
   * Model-facing refusal. Present when blocked.
   * Confirm-tier commands refuse with a clear message (no interactive hang).
   */
  message?: string;
}

/**
 * Classify and enforce destructive patterns for the live tool loop.
 *
 * Default policy (headless-safe):
 * - `block` → hard refuse (catastrophic / unambiguous)
 * - `confirm` → refuse with a clear message the model can react to
 *   (no approval wait that eval/headless runs cannot answer)
 * - When `approvalsResolved` is true, `confirm` is allowed through;
 *   `block` still hard-refuses.
 */
export function enforceLiveDestructiveCommand(input: {
  command: string;
  args?: readonly string[];
  raw?: string;
  workspaceRoot?: string;
  cwd?: string;
  /** When true, confirm-tier commands may proceed. Block still refuses. */
  approvalsResolved?: boolean;
  /** Override default-on live guard (`false` disables). */
  enabled?: boolean;
  env?: NodeJS.ProcessEnv;
}): LiveDestructiveEnforcement {
  const verdict = classifyDestructiveCommand({
    command: input.command,
    ...(input.args !== undefined ? { args: input.args } : {}),
    ...(input.raw !== undefined ? { raw: input.raw } : {}),
    ...(input.workspaceRoot !== undefined
      ? { workspaceRoot: input.workspaceRoot }
      : {}),
    ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
  } satisfies ClassifyDestructiveCommandInput);

  if (
    !isLiveDestructiveCommandGuardEnabled(input.enabled, input.env ?? process.env)
  ) {
    return { blocked: false, verdict };
  }

  if (verdict.decision === "allow") {
    return { blocked: false, verdict };
  }

  if (verdict.decision === "confirm" && input.approvalsResolved) {
    return { blocked: false, verdict };
  }

  const kind =
    verdict.decision === "block" ? "hard-blocked" : "refused";
  const message =
    `destructive_command_${kind}: ${verdict.reason}` +
    ` (category=${verdict.category}` +
    (verdict.matchedPattern ? `; pattern=${verdict.matchedPattern}` : "") +
    `). Choose a safer alternative` +
    (verdict.decision === "confirm"
      ? " or obtain explicit user approval before retrying."
      : " — this pattern is not allowed on the live agent path.");

  return { blocked: true, verdict, message };
}

/** Workspace-scoped redactor (loads project `.env*` once per root). */
export function getLivePathSecretRedactor(
  workspaceRoot?: string,
): SecretRedactionMiddleware {
  if (!workspaceRoot) return getSharedSecretRedactionMiddleware();
  const key = resolve(workspaceRoot);
  let existing = workspaceRedactors.get(key);
  if (!existing) {
    existing = createSecretRedactionMiddleware({ workspaceRoot: key });
    workspaceRedactors.set(key, existing);
  }
  return existing;
}

/** Redact tool / trajectory text with X12-B middleware (+ workspace env secrets). */
export function redactLivePathText(
  text: string,
  workspaceRoot?: string,
): string {
  if (typeof text !== "string" || text.length === 0) return text;
  try {
    return getLivePathSecretRedactor(workspaceRoot).redactText(text);
  } catch {
    return text;
  }
}

/** Recursive object redaction for payloads / trajectory records. */
export function redactLivePathValue<T>(value: T, workspaceRoot?: string): T {
  try {
    return getLivePathSecretRedactor(workspaceRoot).redactObject(value);
  } catch {
    return value;
  }
}

export function resolveLiveAuditDirectory(input: {
  workspaceRoot: string;
  auditDirectory?: string;
  projectOSRoot?: string;
}): string {
  if (input.auditDirectory?.trim()) return resolve(input.auditDirectory.trim());
  if (input.projectOSRoot?.trim()) return resolve(input.projectOSRoot.trim());
  return join(resolve(input.workspaceRoot), ".projectos");
}

/**
 * Best-effort append to `.projectos/audit.jsonl` (or `auditDirectory`).
 * Never throws — audit I/O failures are swallowed.
 */
export function recordLivePathAuditEvent(input: {
  workspaceRoot: string;
  auditDirectory?: string;
  projectOSRoot?: string;
  runId: string;
  action: AuditTrailActionType;
  summary: string;
  paths?: readonly string[];
  exitCode?: number | null;
  meta?: Record<string, unknown>;
}): AuditTrailRecord | null {
  try {
    const directory = resolveLiveAuditDirectory(input);
    return createAuditTrail({
      directory,
      redactor: getLivePathSecretRedactor(input.workspaceRoot),
    }).append({
      runId: input.runId,
      action: input.action,
      summary: input.summary,
      ...(input.paths !== undefined ? { paths: input.paths } : {}),
      ...(input.exitCode !== undefined ? { exitCode: input.exitCode } : {}),
      ...(input.meta !== undefined ? { meta: input.meta } : {}),
    });
  } catch {
    return null;
  }
}

/** Format a short command summary for audit rows. */
export function formatLiveCommandSummary(
  command: string,
  args: readonly string[] = [],
): string {
  const line = [command, ...args].filter(Boolean).join(" ").trim();
  return line.length > 0 ? line.slice(0, 500) : "<empty-command>";
}
