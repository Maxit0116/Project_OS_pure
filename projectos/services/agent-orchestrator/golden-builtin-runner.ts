import { resolve } from "node:path";

import type { ModelProfile } from "../../contracts/settings.js";
import type { SecretStore } from "../../persistence/secret-store.js";
import { ProjectOSError } from "../../errors.js";
import { runAgentToolLoop } from "../agent-tool-loop/index.js";
import { writeCapabilityContext } from "../harness/tool-policy.js";
import type {
  BuiltinToolLoopRunner,
  BuiltinToolLoopRunnerResult,
} from "../harness/runtime-adapters/agent-tool-loop-adapter.js";
import { createGatewayAgentToolLoopModel } from "./gateway-tool-loop-model.js";

export interface GoldenBuiltinRunnerOptions {
  secretStore: SecretStore;
  resolveModelProfile: (input: {
    projectId?: string;
    cwd: string;
  }) => ModelProfile | undefined;
  resolveProjectId?: (cwd: string) => string | undefined;
  resolveProjectOSRoot?: (cwd: string) => string | undefined;
  auditDirectory?: string;
}

/**
 * Production Path C builtin runner: in-process AgentToolLoop with the
 * V7 golden 6-primitive tool profile (default).
 */
export function createGoldenBuiltinRunner(
  options: GoldenBuiltinRunnerOptions,
): BuiltinToolLoopRunner {
  return async (input): Promise<BuiltinToolLoopRunnerResult> => {
    const projectId = options.resolveProjectId?.(input.cwd);
    const profile = options.resolveModelProfile({
      cwd: input.cwd,
      ...(projectId ? { projectId } : {}),
    });
    if (!profile) {
      return {
        ok: false,
        errorMessage:
          "Built-in AgentToolLoop needs a configured model profile",
      };
    }
    const resolvedProjectId = projectId ?? "project";
    const projectOSRoot =
      options.resolveProjectOSRoot?.(input.cwd) ??
      resolve(input.cwd, ".projectos");

    try {
      const model = createGatewayAgentToolLoopModel({
        profile,
        secretStore: options.secretStore,
        projectId: resolvedProjectId,
        onDelta: (delta) => {
          if (delta.kind === "text" && delta.text) {
            input.onEvent?.({ type: "text_delta", text: delta.text });
          } else if (delta.kind === "reasoning" && delta.text) {
            input.onEvent?.({ type: "reasoning_delta", text: delta.text });
          }
        },
      });

      const result = await runAgentToolLoop({
        workspaceRoot: input.cwd,
        projectId: resolvedProjectId,
        runId: input.sessionId ?? `builtin_${Date.now()}`,
        projectOSRoot,
        userPrompt: input.prompt,
        model,
        policy: writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["**/*"],
        }),
        permissionRules: [],
        toolProfile: "golden",
        ...(input.signal ? { signal: input.signal } : {}),
        sandboxApprovalResolved: true,
        policyAskResolved: true,
        ...(options.auditDirectory
          ? { auditDirectory: options.auditDirectory }
          : {}),
        onEvent: (event) => {
          if (event.kind === "tool_call") {
            input.onEvent?.({
              type: "tool_start",
              toolCallId: event.callId,
              name: event.toolName,
              input: event.arguments,
            });
          } else if (event.kind === "tool_result") {
            input.onEvent?.({
              type: "tool_result",
              toolCallId: event.callId,
              name: event.toolName,
              output: event.content,
              isError: !event.ok,
            });
          } else if (event.kind === "file_diff") {
            input.onEvent?.({
              type: "diff_preview",
              path: event.path,
              kind: "update",
              diff: event.diff,
            });
          }
        },
      });

      const sessionMeta = input.sessionId
        ? { sessionId: input.sessionId }
        : {};
      if (result.status === "aborted") {
        return { ok: false, cancelled: true, ...sessionMeta };
      }
      if (result.status === "failed" || result.status === "budget_exhausted") {
        return {
          ok: false,
          errorMessage: result.error || result.stopReason || "builtin failed",
          ...sessionMeta,
        };
      }
      return {
        ok: true,
        resultText: result.finalOutput,
        ...sessionMeta,
        usage: {
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
        },
      };
    } catch (error) {
      const sessionMeta = input.sessionId
        ? { sessionId: input.sessionId }
        : {};
      if (input.signal?.aborted) {
        return { ok: false, cancelled: true, ...sessionMeta };
      }
      if (error instanceof ProjectOSError) {
        return {
          ok: false,
          errorMessage: error.message,
          ...sessionMeta,
        };
      }
      return {
        ok: false,
        errorMessage: error instanceof Error ? error.message : String(error),
        ...sessionMeta,
      };
    }
  };
}
