import type { ModelProfile, ThinkingDepth } from "../../contracts/settings.js";
import type { ModelToolCall } from "../../contracts/model-gateway.js";
import type { ModelGateway } from "../model-gateway/gateway.js";
import type { ProviderStreamDelta } from "../model-gateway/streaming.js";
import type { ProviderMessage } from "../model-gateway/providers.js";
import type {
  AgentLoopMessage,
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolCallRequest,
  AgentToolLoopModel,
} from "../agent-tool-loop/types.js";

export interface CreateGatewayToolLoopModelOptions {
  gateway: ModelGateway;
  profile: ModelProfile;
  projectId: string;
  thinkingDepth?: ThinkingDepth;
  /**
   * Invoked for each provider text/reasoning delta during `completeAgentTurn`.
   * LocalApi maps these into `StreamingDeltaEvent` for desktop IPC.
   */
  onDelta?: (delta: ProviderStreamDelta) => void;
}

/**
 * Bridge AgentToolLoop's turn API onto ModelGateway.completeAgentTurn so coding
 * runs get live `onDelta` chunks and multi-tool call responses.
 */
export function createGatewayToolLoopModel(
  options: CreateGatewayToolLoopModelOptions,
): AgentToolLoopModel {
  return {
    async completeTurn(
      request: AgentModelTurnRequest,
    ): Promise<AgentModelTurnResponse> {
      const signal = request.signal;
      if (signal?.aborted) {
        throw new Error("Model turn aborted");
      }
      const result = await options.gateway.completeAgentTurn(options.profile, {
        projectId: options.projectId,
        systemPrompt: request.systemPrompt,
        messages: toProviderMessages(request.messages),
        tools: request.tools,
        ...(signal ? { signal } : {}),
        ...(options.thinkingDepth
          ? { thinkingDepth: options.thinkingDepth }
          : {}),
        ...(options.onDelta ? { onDelta: options.onDelta } : {}),
      });

      const toolCalls = (result.toolCalls ?? [])
        .map(parseToolCall)
        .filter((call): call is AgentToolCallRequest => call !== undefined);

      return {
        output: result.output,
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
        ...(result.finishReason ? { finishReason: result.finishReason } : {}),
        usage: {
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
        },
      };
    },
  };
}

function toProviderMessages(messages: AgentLoopMessage[]): ProviderMessage[] {
  const out: ProviderMessage[] = [];
  for (const message of messages) {
    if (message.role === "system") {
      // System prompt is passed separately to completeAgentTurn.
      continue;
    }
    if (message.role === "user") {
      out.push({ role: "user", content: message.content });
      continue;
    }
    if (message.role === "assistant") {
      const toolCalls = message.toolCalls?.map(
        (call): ModelToolCall => ({
          id: call.id,
          name: call.name,
          arguments: JSON.stringify(call.arguments ?? {}),
        }),
      );
      out.push({
        role: "assistant",
        content: message.content,
        ...(toolCalls?.length ? { toolCalls } : {}),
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

function parseToolCall(call: ModelToolCall): AgentToolCallRequest | undefined {
  let args: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(call.arguments || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      args = parsed as Record<string, unknown>;
    }
  } catch {
    args = { raw: call.arguments };
  }
  if (!call.id || !call.name) return undefined;
  return { id: call.id, name: call.name, arguments: args };
}
