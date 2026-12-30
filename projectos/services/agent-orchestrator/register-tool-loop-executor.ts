import type { ModelProfile } from "../../contracts/settings.js";
import type { ToolPermissionRule } from "../../contracts/tool-policy.js";
import type { SecretStore } from "../../persistence/secret-store.js";
import type { ExecutorRegistry } from "../harness/executor-registry.js";
import type { ExecutorTask } from "../../contracts/executor-adapter.js";
import { ProjectOSError } from "../../errors.js";
import { createGatewayAgentToolLoopModel } from "./gateway-tool-loop-model.js";
import {
  AgentToolLoopExecutorAdapter,
  TOOL_LOOP_EXECUTOR_ID,
  type AgentToolLoopExecutorOptions,
  type AgentToolLoopExecutorResolveModelInput,
} from "./tool-loop-executor.js";
import type { AgentToolLoopBudget } from "../agent-tool-loop/types.js";

export interface RegisterToolLoopExecutorOptions {
  registry: ExecutorRegistry;
  secretStore: SecretStore;
  resolveModelProfile: (task: ExecutorTask) => ModelProfile | undefined;
  resolveWorkspaceRoot: (task: ExecutorTask) => string | undefined;
  resolveProjectOSRoot?: (task: ExecutorTask) => string | undefined;
  resolvePermissionRules?: (task: ExecutorTask) => readonly ToolPermissionRule[];
  /** Tests inject a deterministic model; production uses the gateway stream bridge. */
  resolveModel?: (
    input: AgentToolLoopExecutorResolveModelInput,
  ) => ReturnType<AgentToolLoopExecutorOptions["resolveModel"]>;
  auditDirectory?: string;
  budget?: AgentToolLoopBudget;
}

/**
 * Register the opt-in Path A `tool-loop` executor once. Safe to call when already
 * registered (no-op). Default builds leave the slot empty until this runs.
 */
export function registerToolLoopExecutor(
  options: RegisterToolLoopExecutorOptions,
): AgentToolLoopExecutorAdapter | undefined {
  if (options.registry.resolve(TOOL_LOOP_EXECUTOR_ID)) {
    return options.registry.resolve(TOOL_LOOP_EXECUTOR_ID) as AgentToolLoopExecutorAdapter;
  }

  const adapter = new AgentToolLoopExecutorAdapter({
    resolveModel: async (input) => {
      if (options.resolveModel) {
        return options.resolveModel(input);
      }
      const profile = options.resolveModelProfile(input.task);
      if (!profile) {
        throw new ProjectOSError(
          "settings_not_found",
          "Agent Tool Loop needs a configured model profile",
        );
      }
      return createGatewayAgentToolLoopModel({
        profile,
        secretStore: options.secretStore,
        projectId: input.task.projectId,
        ...(input.onDelta ? { onDelta: input.onDelta } : {}),
      });
    },
    resolveWorkspaceRoot: options.resolveWorkspaceRoot,
    ...(options.resolveProjectOSRoot
      ? { resolveProjectOSRoot: options.resolveProjectOSRoot }
      : {}),
    ...(options.resolvePermissionRules
      ? { resolvePermissionRules: options.resolvePermissionRules }
      : {}),
    ...(options.auditDirectory ? { auditDirectory: options.auditDirectory } : {}),
    ...(options.budget ? { budget: options.budget } : {}),
  });
  options.registry.register(adapter);
  return adapter;
}

export { TOOL_LOOP_EXECUTOR_ID };
