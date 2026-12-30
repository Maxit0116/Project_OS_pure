import { ClaudeCodeAdapter } from "./claude-code-adapter.js";
import { CodexCliAdapter } from "./codex-cli-adapter.js";
import { probeRuntimeBinaries, type WhichImpl } from "./probe.js";
import {
  CLAUDE_CODE_RUNTIME_ID,
  CODEX_RUNTIME_ID,
  type RuntimeAdapter,
  type RuntimePreference,
  type RuntimeProfileId,
} from "./types.js";

/** Prefer Claude Code, then Codex, when preference is `auto`. */
export const DEFAULT_RUNTIME_ORDER: readonly RuntimeProfileId[] = [
  CLAUDE_CODE_RUNTIME_ID,
  CODEX_RUNTIME_ID,
] as const;

export interface CreateRuntimeAdaptersOptions {
  which?: WhichImpl;
  /** Register adapters even when the binary is missing (unit tests). */
  forceRegister?: boolean | readonly RuntimeProfileId[];
  claude?: ConstructorParameters<typeof ClaudeCodeAdapter>[0];
  codex?: ConstructorParameters<typeof CodexCliAdapter>[0];
}

function shouldForce(
  force: CreateRuntimeAdaptersOptions["forceRegister"],
  id: RuntimeProfileId,
): boolean {
  if (force === true) return true;
  if (Array.isArray(force)) return force.includes(id);
  return false;
}

/**
 * Build the Claude Code + Codex adapters that are actually available on PATH
 * (or force-registered for tests). Empty when neither CLI is installed.
 */
export function createRuntimeAdapters(
  options: CreateRuntimeAdaptersOptions = {},
): RuntimeAdapter[] {
  const which = options.which;
  const probes = probeRuntimeBinaries(which);
  const adapters: RuntimeAdapter[] = [];

  if (probes[CLAUDE_CODE_RUNTIME_ID].available || shouldForce(options.forceRegister, CLAUDE_CODE_RUNTIME_ID)) {
    adapters.push(new ClaudeCodeAdapter({
      ...(options.claude ?? {}),
      ...(which ? { which } : {}),
    }));
  }
  if (probes[CODEX_RUNTIME_ID].available || shouldForce(options.forceRegister, CODEX_RUNTIME_ID)) {
    adapters.push(new CodexCliAdapter({
      ...(options.codex ?? {}),
      ...(which ? { which } : {}),
    }));
  }
  return adapters;
}

/**
 * Pick one runtime id from the available set using an explicit preference or
 * auto-probe order. Returns undefined when nothing matches — callers must keep
 * model-profile execution as the fallback (CI/dev without CLIs).
 */
export function selectRuntimeAdapter(
  available: readonly RuntimeAdapter[],
  preference: RuntimePreference = "auto",
): RuntimeAdapter | undefined {
  if (available.length === 0) return undefined;
  if (preference !== "auto") {
    return available.find((adapter) => adapter.id === preference);
  }
  for (const id of DEFAULT_RUNTIME_ORDER) {
    const match = available.find((adapter) => adapter.id === id);
    if (match) return match;
  }
  return available[0];
}

export function selectRuntimeProfileId(
  availableIds: readonly RuntimeProfileId[],
  preference: RuntimePreference = "auto",
): RuntimeProfileId | undefined {
  if (availableIds.length === 0) return undefined;
  if (preference !== "auto") {
    return availableIds.includes(preference) ? preference : undefined;
  }
  for (const id of DEFAULT_RUNTIME_ORDER) {
    if (availableIds.includes(id)) return id;
  }
  return availableIds[0];
}
