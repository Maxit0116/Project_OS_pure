import type { ExecutorTask } from "../../contracts/executor-adapter.js";
import type { ExecutorRegistry } from "../harness/executor-registry.js";
import {
  CodingEngineSelector,
  selectCodingEngine,
  type CodingEngineSelectorOptions,
} from "../harness/runtime-adapters/coding-engine-selector.js";
import {
  BUILTIN_TOOL_LOOP_RUNTIME_ID,
  type CodingEngineId,
  type CodingEnginePreference,
  type CodingRuntimeSession,
} from "../harness/runtime-adapters/types.js";
import {
  CODING_ENGINE_AUTO_ID,
  type CodingAdapterCheckpoint,
} from "./coding-adapter-checkpoint.js";
import type { CodingApprovalRegistry } from "./coding-approval-registry.js";
import { CodingEngineExecutorAdapter } from "./coding-engine-executor.js";

export interface RegisterCodingEngineExecutorsOptions {
  registry: ExecutorRegistry;
  /** Selector / probe options (which, forceRegister, builtin runner, …). */
  selector?: CodingEngineSelectorOptions;
  /**
   * Replace `selector.createSessions()` (tests inject mock native CLIs).
   * When set, concrete engines are registered from this list.
   */
  sessions?: CodingRuntimeSession[];
  /**
   * When true (default), register an `"auto"` executor that prefers healthy
   * native CLIs then falls back to `builtin-tool-loop`.
   */
  registerAuto?: boolean;
  /**
   * When true (default), register every healthy (or force-registered) session
   * as its own picker entry in addition to auto.
   */
  registerConcreteEngines?: boolean;
  resolveWorkspaceRoot?: (task: ExecutorTask) => string | undefined;
  approvalRegistry?: CodingApprovalRegistry;
  loadCodingCheckpoint?: (
    task: ExecutorTask,
  ) => CodingAdapterCheckpoint | undefined;
  persistCodingCheckpoint?: (
    task: ExecutorTask,
    checkpoint: CodingAdapterCheckpoint,
  ) => void;
  approvalTimeoutMs?: number;
}

export interface RegisteredCodingEngines {
  selector: CodingEngineSelector;
  adapters: CodingEngineExecutorAdapter[];
  /** Concrete sessions currently available (including builtin). */
  sessions: CodingRuntimeSession[];
}

const ENGINE_LABELS: Record<CodingEngineId, string> = {
  "claude-code": "Claude Code CLI",
  codex: "Codex CLI",
  acp: "ACP Agent",
  "grok-build": "Grok Build Cloud Agents",
  "builtin-tool-loop": "Built-in AgentToolLoop (golden)",
};

/**
 * Register Path C Dual-Engine executors on the harness registry.
 * Safe to call when ids are already present (skips duplicates).
 */
export function registerCodingEngineExecutors(
  options: RegisterCodingEngineExecutorsOptions,
): RegisteredCodingEngines {
  const selector = new CodingEngineSelector(options.selector ?? {});
  const sessions =
    options.sessions ?? selector.createSessions();
  const adapters: CodingEngineExecutorAdapter[] = [];

  const resolveSession = (
    preference: CodingEnginePreference,
    engineKind?: CodingEngineId,
  ): CodingRuntimeSession | undefined => {
    // Resume always pins the engine that ran turn 1.
    if (engineKind) {
      const pinned = sessions.find((session) => session.engineId === engineKind);
      if (pinned) return pinned;
      // Session list may have changed (binary disappeared) — rebuild.
      const fresh = options.sessions ?? selector.createSessions();
      return fresh.find((session) => session.engineId === engineKind);
    }
    if (options.sessions) {
      return selectCodingEngine(options.sessions, preference);
    }
    return selector.select(preference);
  };

  const shared = {
    resolveSession,
    ...(options.resolveWorkspaceRoot
      ? { resolveWorkspaceRoot: options.resolveWorkspaceRoot }
      : {}),
    ...(options.approvalRegistry
      ? { approvalRegistry: options.approvalRegistry }
      : {}),
    ...(options.loadCodingCheckpoint
      ? { loadCodingCheckpoint: options.loadCodingCheckpoint }
      : {}),
    ...(options.persistCodingCheckpoint
      ? { persistCodingCheckpoint: options.persistCodingCheckpoint }
      : {}),
    ...(options.approvalTimeoutMs !== undefined
      ? { approvalTimeoutMs: options.approvalTimeoutMs }
      : {}),
  };

  const registerOne = (
    id: string,
    label: string,
    preference: CodingEnginePreference,
  ): CodingEngineExecutorAdapter | undefined => {
    if (options.registry.resolve(id)) return undefined;
    const adapter = new CodingEngineExecutorAdapter({
      id,
      label,
      preference,
      ...shared,
    });
    options.registry.register(adapter);
    adapters.push(adapter);
    return adapter;
  };

  if (options.registerConcreteEngines !== false) {
    // Prefer stable order: selector session order already follows probe order.
    const seen = new Set<string>();
    for (const session of sessions) {
      if (seen.has(session.engineId)) continue;
      seen.add(session.engineId);
      registerOne(
        session.engineId,
        session.label || ENGINE_LABELS[session.engineId] || session.engineId,
        session.engineId,
      );
    }
    // Ensure builtin is listed even if createSessions omitted it.
    if (!seen.has(BUILTIN_TOOL_LOOP_RUNTIME_ID)) {
      registerOne(
        BUILTIN_TOOL_LOOP_RUNTIME_ID,
        ENGINE_LABELS[BUILTIN_TOOL_LOOP_RUNTIME_ID],
        BUILTIN_TOOL_LOOP_RUNTIME_ID,
      );
    }
  }

  if (options.registerAuto !== false) {
    registerOne(
      CODING_ENGINE_AUTO_ID,
      "Auto (native CLI → built-in tool-loop)",
      "auto",
    );
  }

  return { selector, adapters, sessions };
}
