import { accessSync, constants } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

import {
  ACP_RUNTIME_ID,
  BUILTIN_TOOL_LOOP_RUNTIME_ID,
  CLAUDE_CODE_RUNTIME_ID,
  CODEX_RUNTIME_ID,
  type CodingEngineId,
  type RuntimeProbeResult,
  type RuntimeProfileId,
} from "./types.js";

export const CLAUDE_CODE_COMMAND = "claude";
export const CODEX_COMMAND = "codex";
export const ACP_DEFAULT_COMMAND = "acp-agent";

export type WhichImpl = (command: string) => string | undefined;

/**
 * Resolve an executable on PATH without spawning a shell. Absolute paths are
 * accepted as-is when they are executable for the current user.
 */
export function whichOnPath(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (!command || /[\0\s;|&$`<>]/.test(command)) return undefined;
  if (command.includes("/") || command.includes("\\")) {
    if (isAbsolute(command) && isExecutableFile(command)) return command;
    return undefined;
  }
  const pathEnv = env.PATH ?? env.Path ?? "";
  const extensions =
    process.platform === "win32"
      ? (env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean)
      : [""];
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue;
    for (const ext of extensions) {
      const candidate = join(dir, `${command}${ext}`);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return undefined;
}

function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    try {
      // Windows often lacks an execute bit; existence is enough for PATH hits.
      if (process.platform === "win32") {
        accessSync(path, constants.F_OK);
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }
}

export function probeCommand(
  id: CodingEngineId | RuntimeProfileId,
  command: string,
  which: WhichImpl = whichOnPath,
): RuntimeProbeResult {
  const resolved = which(command);
  if (!resolved) {
    return {
      id,
      available: false,
      command,
      detail: `'${command}' was not found on PATH`,
    };
  }
  return {
    id,
    available: true,
    command: resolved,
  };
}

export function probeClaudeCode(which: WhichImpl = whichOnPath): RuntimeProbeResult {
  return probeCommand(CLAUDE_CODE_RUNTIME_ID, CLAUDE_CODE_COMMAND, which);
}

export function probeCodex(which: WhichImpl = whichOnPath): RuntimeProbeResult {
  return probeCommand(CODEX_RUNTIME_ID, CODEX_COMMAND, which);
}

export function probeRuntimeBinaries(
  which: WhichImpl = whichOnPath,
): Record<RuntimeProfileId, RuntimeProbeResult> {
  return {
    [CLAUDE_CODE_RUNTIME_ID]: probeClaudeCode(which),
    [CODEX_RUNTIME_ID]: probeCodex(which),
  };
}

export function probeAcp(
  which: WhichImpl = whichOnPath,
  command: string = ACP_DEFAULT_COMMAND,
): RuntimeProbeResult {
  return probeCommand(ACP_RUNTIME_ID, command, which);
}

export function probeBuiltinToolLoop(): RuntimeProbeResult {
  return {
    id: BUILTIN_TOOL_LOOP_RUNTIME_ID,
    available: true,
    command: "builtin-tool-loop",
    detail: "In-process AgentToolLoop",
  };
}
