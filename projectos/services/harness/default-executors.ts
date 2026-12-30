import { ExecutorRegistry } from "./executor-registry.js";
import { ScriptedExecutorAdapter } from "./scripted-executor.js";
import {
  createRuntimeAdapters,
  ExternalCliExecutorAdapter,
  selectRuntimeAdapter,
  type CreateRuntimeAdaptersOptions,
  type RuntimePreference,
} from "./runtime-adapters/index.js";
import type { NodeExecutorAdapter } from "./executor-adapter.js";

export interface CreateExecutorRegistryOptions {
  scripted: boolean;
  /**
   * Prefer a specific external CLI when several are installed. `auto` picks
   * Claude Code first, then Codex. Missing binaries stay unregistered so CI
   * and bare dev environments behave exactly as before.
   */
  runtimePreference?: RuntimePreference;
  /** Resolve the open project root for CLI `cwd`. */
  resolveWorkspaceRoot?: () => string | undefined;
  /** Test/override hooks for availability probing and adapter construction. */
  runtime?: CreateRuntimeAdaptersOptions;
  /**
   * When true, register every available (or force-registered) CLI adapter.
   * When false (default), register only the one selected by `runtimePreference`
   * so the picker stays focused. Scripted remains independent.
   */
  registerAllAvailableRuntimes?: boolean;
  /**
   * Optional pre-built adapters to register after scripted/CLI (e.g. Path A
   * `tool-loop`). Desktop/LocalApi normally register tool-loop themselves;
   * this hook keeps createExecutorRegistry usable for composition in tests.
   */
  extraAdapters?: readonly NodeExecutorAdapter[];
}

/**
 * The executors a build offers besides model profiles. Production registers
 * only locally installed Claude Code / Codex CLIs (when present). The scripted
 * executor is added only for development and demo builds.
 */
export function createExecutorRegistry(
  options: CreateExecutorRegistryOptions,
): ExecutorRegistry {
  const registry = new ExecutorRegistry();
  if (options.scripted) registry.register(new ScriptedExecutorAdapter());

  const runtimeAdapters = createRuntimeAdapters(options.runtime ?? {});
  const preference = options.runtimePreference ?? "auto";
  const selected = selectRuntimeAdapter(runtimeAdapters, preference);
  const toRegister = options.registerAllAvailableRuntimes
    ? runtimeAdapters
    : selected
      ? [selected]
      : [];

  for (const adapter of toRegister) {
    registry.register(
      new ExternalCliExecutorAdapter(adapter, {
        ...(options.resolveWorkspaceRoot
          ? { resolveWorkspaceRoot: options.resolveWorkspaceRoot }
          : {}),
      }),
    );
  }
  for (const adapter of options.extraAdapters ?? []) {
    registry.register(adapter);
  }
  return registry;
}
