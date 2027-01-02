import {
  AcpJsonRpcAdapter,
  type AcpJsonRpcAdapterOptions,
} from "./acp-jsonrpc-adapter.js";
import {
  AgentToolLoopAdapter,
  type AgentToolLoopAdapterOptions,
} from "./agent-tool-loop-adapter.js";
import {
  ClaudeCodeAdapter,
  type ClaudeCodeAdapterOptions,
} from "./claude-code-adapter.js";
import {
  CodexCliAdapter,
  type CodexCliAdapterOptions,
} from "./codex-cli-adapter.js";
import {
  GrokBuildAdapter,
  GROK_BUILD_COMMAND,
  type GrokBuildAdapterOptions,
} from "./grok-build-adapter.js";
import {
  ACP_DEFAULT_COMMAND,
  CLAUDE_CODE_COMMAND,
  CODEX_COMMAND,
  probeCommand,
  whichOnPath,
  type WhichImpl,
} from "./probe.js";
import {
  ACP_RUNTIME_ID,
  BUILTIN_TOOL_LOOP_RUNTIME_ID,
  CLAUDE_CODE_RUNTIME_ID,
  CODEX_RUNTIME_ID,
  GROK_BUILD_RUNTIME_ID,
  type CodingEngineId,
  type CodingEnginePreference,
  type CodingRuntimeSession,
  type RuntimeProbeResult,
} from "./types.js";

/** Prefer healthy native CLIs, then ACP, then the built-in tool-loop. */
export const DEFAULT_CODING_ENGINE_ORDER: readonly CodingEngineId[] = [
  CLAUDE_CODE_RUNTIME_ID,
  CODEX_RUNTIME_ID,
  ACP_RUNTIME_ID,
  BUILTIN_TOOL_LOOP_RUNTIME_ID,
] as const;

export interface CodingEngineSelectorOptions {
  which?: WhichImpl;
  preference?: CodingEnginePreference;
  /** Absolute / configured ACP agent binary (OpenCode, Gemini CLI, …). */
  acpCommand?: string;
  acpArgs?: readonly string[];
  /** Force-register engines even when the binary is missing (tests). */
  forceRegister?: boolean | readonly CodingEngineId[];
  claude?: ClaudeCodeAdapterOptions;
  codex?: CodexCliAdapterOptions;
  acp?: AcpJsonRpcAdapterOptions;
  grokBuild?: GrokBuildAdapterOptions;
  builtin?: AgentToolLoopAdapterOptions;
  /**
   * When false, omit the always-available builtin fallback from auto
   * selection results (rare; tests that assert native-only behavior).
   * Default true.
   */
  includeBuiltinFallback?: boolean;
}

function shouldForce(
  force: CodingEngineSelectorOptions["forceRegister"],
  id: CodingEngineId,
): boolean {
  if (force === true) return true;
  if (Array.isArray(force)) return force.includes(id);
  return false;
}

/**
 * Live binary health-check across Claude Code, Codex, ACP, and the built-in
 * tool-loop. Builtin is always available (in-process).
 */
export function probeAvailableRuntimes(
  which: WhichImpl = whichOnPath,
  options: {
    acpCommand?: string;
  } = {},
): Record<CodingEngineId, RuntimeProbeResult> {
  const acpCommand = options.acpCommand ?? ACP_DEFAULT_COMMAND;
  const grokKeyPresent = Boolean(
    process.env.GROK_BUILD_API_KEY?.trim() ||
      process.env.CURSOR_API_KEY?.trim(),
  );
  return {
    [CLAUDE_CODE_RUNTIME_ID]: probeCommand(
      CLAUDE_CODE_RUNTIME_ID,
      CLAUDE_CODE_COMMAND,
      which,
    ),
    [CODEX_RUNTIME_ID]: probeCommand(CODEX_RUNTIME_ID, CODEX_COMMAND, which),
    [ACP_RUNTIME_ID]: probeCommand(ACP_RUNTIME_ID, acpCommand, which),
    [GROK_BUILD_RUNTIME_ID]: {
      id: GROK_BUILD_RUNTIME_ID,
      available: grokKeyPresent,
      command: GROK_BUILD_COMMAND,
      detail: grokKeyPresent
        ? "GROK_BUILD_API_KEY / CURSOR_API_KEY present (Cloud Agents API)"
        : "GROK_BUILD_API_KEY (or CURSOR_API_KEY) is unset. Set it in the environment (or pass apiKey in config) — never commit the key.",
    },
    [BUILTIN_TOOL_LOOP_RUNTIME_ID]: {
      id: BUILTIN_TOOL_LOOP_RUNTIME_ID,
      available: true,
      command: "builtin-tool-loop",
      detail: "In-process AgentToolLoop",
    },
  };
}

export class CodingEngineSelector {
  private readonly which: WhichImpl;
  private readonly preference: CodingEnginePreference;
  private readonly options: CodingEngineSelectorOptions;

  constructor(options: CodingEngineSelectorOptions = {}) {
    this.which = options.which ?? whichOnPath;
    this.preference = options.preference ?? "auto";
    this.options = options;
  }

  /** Snapshot availability for every known engine. */
  probe(): Record<CodingEngineId, RuntimeProbeResult> {
    const acpCommand = this.options.acpCommand ?? this.options.acp?.command;
    return probeAvailableRuntimes(this.which, {
      ...(acpCommand ? { acpCommand } : {}),
    });
  }

  /** Build CodingRuntimeSession instances that are healthy (or force-registered). */
  createSessions(): CodingRuntimeSession[] {
    const probes = this.probe();
    const sessions: CodingRuntimeSession[] = [];
    const includeBuiltin = this.options.includeBuiltinFallback !== false;

    if (
      probes[CLAUDE_CODE_RUNTIME_ID].available ||
      shouldForce(this.options.forceRegister, CLAUDE_CODE_RUNTIME_ID)
    ) {
      sessions.push(
        new ClaudeCodeAdapter({
          ...(this.options.claude ?? {}),
          which: this.which,
        }).asCodingSession(),
      );
    }

    if (
      probes[CODEX_RUNTIME_ID].available ||
      shouldForce(this.options.forceRegister, CODEX_RUNTIME_ID)
    ) {
      sessions.push(
        new CodexCliAdapter({
          ...(this.options.codex ?? {}),
          which: this.which,
        }).asCodingSession(),
      );
    }

    if (
      probes[ACP_RUNTIME_ID].available ||
      shouldForce(this.options.forceRegister, ACP_RUNTIME_ID)
    ) {
      sessions.push(
        new AcpJsonRpcAdapter({
          command:
            this.options.acpCommand ??
            this.options.acp?.command ??
            ACP_DEFAULT_COMMAND,
          ...(this.options.acpArgs ? { args: this.options.acpArgs } : {}),
          ...(this.options.acp ?? {}),
          which: this.which,
        }),
      );
    }

    if (
      probes[GROK_BUILD_RUNTIME_ID].available ||
      shouldForce(this.options.forceRegister, GROK_BUILD_RUNTIME_ID)
    ) {
      sessions.push(
        new GrokBuildAdapter(this.options.grokBuild ?? {}).asCodingSession(),
      );
    }

    if (
      includeBuiltin &&
      (probes[BUILTIN_TOOL_LOOP_RUNTIME_ID].available ||
        shouldForce(this.options.forceRegister, BUILTIN_TOOL_LOOP_RUNTIME_ID))
    ) {
      sessions.push(new AgentToolLoopAdapter(this.options.builtin ?? {}));
    }

    return sessions;
  }

  /**
   * Pick one engine session. `auto` prefers the first healthy native CLI in
   * {@link DEFAULT_CODING_ENGINE_ORDER}, then ACP, then gracefully falls back
   * to `builtin-tool-loop`.
   */
  select(
    preference: CodingEnginePreference = this.preference,
  ): CodingRuntimeSession | undefined {
    const sessions = this.createSessions();
    return selectCodingEngine(sessions, preference);
  }
}

export function selectCodingEngine(
  available: readonly CodingRuntimeSession[],
  preference: CodingEnginePreference = "auto",
): CodingRuntimeSession | undefined {
  if (available.length === 0) return undefined;
  if (preference !== "auto") {
    return available.find((session) => session.engineId === preference);
  }
  for (const id of DEFAULT_CODING_ENGINE_ORDER) {
    const match = available.find((session) => session.engineId === id);
    if (match) return match;
  }
  return available[0];
}

export function selectCodingEngineId(
  availableIds: readonly CodingEngineId[],
  preference: CodingEnginePreference = "auto",
): CodingEngineId | undefined {
  if (availableIds.length === 0) return undefined;
  if (preference !== "auto") {
    return availableIds.includes(preference) ? preference : undefined;
  }
  for (const id of DEFAULT_CODING_ENGINE_ORDER) {
    if (availableIds.includes(id)) return id;
  }
  return availableIds[0];
}
