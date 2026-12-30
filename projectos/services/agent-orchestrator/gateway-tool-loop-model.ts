import type { ModelProfile } from "../../contracts/settings.js";
import type { SecretStore } from "../../persistence/secret-store.js";
import { ProjectOSError } from "../../errors.js";
import {
  apiKeyRequired,
  createProviderAdapter,
  resolveApiKey,
  resolveProfileForGateway,
  type ProviderMessage,
  type ProviderStreamCompleteInput,
} from "../model-gateway/providers.js";
import type { ProviderStreamHandler } from "../model-gateway/streaming.js";
import type {
  AgentLoopMessage,
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolCallRequest,
  AgentToolLoopModel,
} from "../agent-tool-loop/types.js";

export interface GatewayAgentToolLoopModelOptions {
  profile: ModelProfile;
  secretStore: SecretStore;
  projectId?: string;
  /**
   * Optional per-turn streaming hook. Wired by the executor so token deltas
   * reach the orchestrator StreamingDeltaEvent bus.
   */
  onDelta?: ProviderStreamHandler;
  /** Override the provider round (tests). */
  completeRound?: (
    input: ProviderStreamCompleteInput,
  ) => Promise<{
    output: string;
    finishReason?: string;
    toolCalls?: Array<{ id: string; name: string; arguments: string }>;
    inputTokens: number;
    outputTokens: number;
  }>;
}

/**
 * Bridge `ModelGateway` / provider `completeStream` into one AgentToolLoop turn.
 *
 * AgentToolLoop owns the multi-turn tool loop; this adapter only performs a
 * single provider round with tools + AbortSignal + optional onDelta.
 */
export function createGatewayAgentToolLoopModel(
  options: GatewayAgentToolLoopModelOptions,
): AgentToolLoopModel {
  return {
    async completeTurn(
      request: AgentModelTurnRequest,
    ): Promise<AgentModelTurnResponse> {
      if (request.signal?.aborted) {
        throw new ProjectOSError(
          "operation_cancelled",
          "Model request cancelled",
        );
      }

      const providerInput: ProviderStreamCompleteInput = {
        systemPrompt: request.systemPrompt,
        messages: toProviderMessages(request.messages),
        tools: request.tools,
        ...(request.signal ? { signal: request.signal } : {}),
        ...(options.onDelta ? { onDelta: options.onDelta } : {}),
      };

      if (options.completeRound) {
        const result = await options.completeRound(providerInput);
        return toAgentTurnResponse(result);
      }

      const resolved = resolveProfileForGateway(options.profile);
      const adapter = createProviderAdapter(resolved.apiFormat);
      const apiKey = await resolveApiKey(options.secretStore, resolved);
      if (!apiKey && apiKeyRequired(resolved.apiFormat)) {
        throw new ProjectOSError(
          "model_connection_failed",
          `Model profile '${options.profile.id}' is missing an API key`,
        );
      }

      const runStream =
        typeof adapter.completeStream === "function"
          ? adapter.completeStream.bind(adapter)
          : adapter.complete.bind(adapter);
      const result = await runStream(resolved, apiKey, providerInput);
      return toAgentTurnResponse(result);
    },
  };
}

function toProviderMessages(messages: AgentLoopMessage[]): ProviderMessage[] {
  const out: ProviderMessage[] = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    if (message.role === "user") {
      out.push({ role: "user", content: message.content });
      continue;
    }
    if (message.role === "assistant") {
      out.push({
        role: "assistant",
        content: message.content,
        ...(message.toolCalls?.length
          ? {
              toolCalls: message.toolCalls.map((call) => ({
                id: call.id,
                name: call.name,
                arguments: JSON.stringify(call.arguments ?? {}),
              })),
            }
          : {}),
      });
      continue;
    }
    out.push({
      role: "tool",
      content: message.content,
      toolCallId: message.toolCallId,
    });
  }
  return out;
}

function toAgentTurnResponse(result: {
  output: string;
  finishReason?: string;
  toolCalls?: Array<{ id: string; name: string; arguments: string }>;
  inputTokens: number;
  outputTokens: number;
}): AgentModelTurnResponse {
  const toolCalls = (result.toolCalls ?? [])
    .map(parseToolCall)
    .filter((call): call is AgentToolCallRequest => call !== undefined);
  return {
    output: result.output ?? "",
    ...(result.finishReason ? { finishReason: result.finishReason } : {}),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    usage: {
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    },
  };
}

function parseToolCall(call: {
  id: string;
  name: string;
  arguments: string;
}): AgentToolCallRequest | undefined {
  let args: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(call.arguments || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      args = parsed as Record<string, unknown>;
    }
  } catch {
    args = { raw: call.arguments };
  }
  return {
    id: call.id,
    name: call.name,
    arguments: args,
  };
}
