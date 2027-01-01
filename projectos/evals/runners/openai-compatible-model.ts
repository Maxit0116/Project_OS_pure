/**
 * OpenAI-compatible chat-completions {@link AgentToolLoopModel} for live evals.
 *
 * Supports DeepSeek and any endpoint that speaks `/v1/chat/completions` with
 * tool calling. API keys are read from the caller — never logged or embedded.
 */
import { sanitizeErrorMessage } from "../../utils/sanitize-error-message.js";
import type {
  AgentLoopMessage,
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolCallRequest,
  AgentToolLoopModel,
} from "../../services/agent-tool-loop/index.js";
import type { ModelToolDefinition } from "../../contracts/model-gateway.js";

export const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
export const DEFAULT_DEEPSEEK_MODEL = "deepseek-chat";

export interface OpenAiCompatibleModelOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  /** Max completion tokens per turn (cost guard). */
  maxOutputTokens?: number;
  /** Per-request HTTP timeout. */
  timeoutMs?: number;
  /** Max retries on 429 / 5xx (default 2 = up to 3 attempts). */
  maxRetries?: number;
  /** Injected fetch (tests). */
  fetchImpl?: typeof fetch;
  /** Optional logger — must never receive the raw API key. */
  onRetry?: (info: { attempt: number; status: number; delayMs: number }) => void;
}

export class MissingApiKeyError extends Error {
  readonly code = "missing_api_key" as const;
  /** Env var name that was expected (never a secret value). */
  readonly apiKeyEnvVar: string | undefined;
  constructor(
    message = "DEEPSEEK_API_KEY is unset; skipping live DeepSeek eval",
    apiKeyEnvVar?: string,
  ) {
    super(message);
    this.name = "MissingApiKeyError";
    this.apiKeyEnvVar = apiKeyEnvVar;
  }
}

/** Redact secrets from error / log strings (API keys, Bearer tokens). */
export function redactSecrets(text: string): string {
  return sanitizeErrorMessage(text)
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/gu, "[redacted]")
    .replace(/\b(?:dk|ds)-[A-Za-z0-9_-]{8,}\b/gu, "[redacted]")
    .replace(
      /(["']?(?:api[_-]?key|token|secret|authorization)["']?\s*[:=]\s*["']?)[^"'}\s,]+/giu,
      "$1[redacted]",
    );
}

export function openAiChatCompletionsUrl(baseUrl: string): string {
  const normalized = baseUrl.replace(/\/+$/u, "");
  if (normalized.endsWith("/chat/completions")) return normalized;
  if (normalized.endsWith("/v1")) return `${normalized}/chat/completions`;
  return `${normalized}/v1/chat/completions`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Aborted"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function parseToolArguments(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through — pass empty args rather than crashing the loop.
  }
  return {};
}

/**
 * Build OpenAI chat messages without duplicating the system prompt.
 *
 * `AgentToolLoop` already puts `systemPrompt` into `request.messages` as a
 * leading `{ role: "system" }` entry. Prepending `request.systemPrompt` again
 * doubles ~4k input tokens on every DeepSeek turn.
 */
export function toOpenAiMessages(
  request: AgentModelTurnRequest,
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const messagesHaveSystem = request.messages.some(
    (message) => message.role === "system",
  );
  // Only inject the top-level systemPrompt when the transcript does not already
  // carry a system message (loop engines always include one; bare adapters may not).
  if (request.systemPrompt.trim() && !messagesHaveSystem) {
    out.push({ role: "system", content: request.systemPrompt });
  }
  for (const message of request.messages) {
    out.push(toOpenAiMessage(message));
  }
  // Ensure the latest user prompt is present when messages are empty / mid-turn.
  if (
    request.userPrompt.trim() &&
    !request.messages.some(
      (m) => m.role === "user" && m.content === request.userPrompt,
    )
  ) {
    // AgentToolLoop already folds userPrompt into messages; keep as safety net
    // only when messages lack any user turn.
    if (!request.messages.some((m) => m.role === "user")) {
      out.push({ role: "user", content: request.userPrompt });
    }
  }
  return out;
}

/** Count `role: "system"` entries in a chat-completions message array. */
export function countSystemMessages(
  messages: ReadonlyArray<Record<string, unknown>>,
): number {
  return messages.filter((message) => message.role === "system").length;
}

function toOpenAiMessage(message: AgentLoopMessage): Record<string, unknown> {
  if (message.role === "tool") {
    return {
      role: "tool",
      tool_call_id: message.toolCallId,
      content: message.content,
    };
  }
  if (message.role === "assistant") {
    const toolCalls = message.toolCalls ?? [];
    return {
      role: "assistant",
      content: message.content || null,
      ...(toolCalls.length > 0
        ? {
            tool_calls: toolCalls.map((call) => ({
              id: call.id,
              type: "function",
              function: {
                name: call.name,
                arguments: JSON.stringify(call.arguments ?? {}),
              },
            })),
          }
        : {}),
    };
  }
  return { role: message.role, content: message.content };
}

function toOpenAiTools(
  tools: readonly ModelToolDefinition[],
): Array<Record<string, unknown>> {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.function.name,
      ...(tool.function.description
        ? { description: tool.function.description }
        : {}),
      parameters: tool.function.parameters ?? { type: "object", properties: {} },
    },
  }));
}

interface OpenAiChatResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: Array<{
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    /** DeepSeek native prompt-cache hit count. */
    prompt_cache_hit_tokens?: number;
    prompt_cache_miss_tokens?: number;
    /** OpenAI-compatible nested cache breakdown. */
    prompt_tokens_details?: {
      cached_tokens?: number;
    };
  };
  error?: { message?: string };
}

/**
 * Extract prompt-cache hit tokens from DeepSeek / OpenAI-compatible usage.
 * Prefers DeepSeek top-level `prompt_cache_hit_tokens`, then nested
 * `prompt_tokens_details.cached_tokens`.
 */
export function extractPromptCacheHitTokens(
  usage: OpenAiChatResponse["usage"] | undefined,
): number | undefined {
  if (!usage) return undefined;
  const deepseek = usage.prompt_cache_hit_tokens;
  if (typeof deepseek === "number" && Number.isFinite(deepseek) && deepseek >= 0) {
    return deepseek;
  }
  const nested = usage.prompt_tokens_details?.cached_tokens;
  if (typeof nested === "number" && Number.isFinite(nested) && nested >= 0) {
    return nested;
  }
  return undefined;
}

export function createOpenAiCompatibleToolLoopModel(
  options: OpenAiCompatibleModelOptions,
): AgentToolLoopModel {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new MissingApiKeyError();
  }
  const baseUrl = (options.baseUrl ?? DEFAULT_DEEPSEEK_BASE_URL).trim();
  const model = (options.model ?? DEFAULT_DEEPSEEK_MODEL).trim();
  const maxOutputTokens = options.maxOutputTokens ?? 4096;
  const timeoutMs = options.timeoutMs ?? 90_000;
  const maxRetries = options.maxRetries ?? 2;
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = openAiChatCompletionsUrl(baseUrl);

  return {
    async completeTurn(
      request: AgentModelTurnRequest,
    ): Promise<AgentModelTurnResponse> {
      const body = {
        model,
        messages: toOpenAiMessages(request),
        tools: toOpenAiTools(request.tools),
        tool_choice: request.tools.length > 0 ? "auto" : undefined,
        max_tokens: request.maxOutputTokens ?? maxOutputTokens,
        temperature: 0,
      };

      let lastError = "OpenAI-compatible request failed";
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        if (request.signal?.aborted) {
          throw new Error("Aborted");
        }
        const controller = new AbortController();
        const onAbort = (): void => controller.abort();
        request.signal?.addEventListener("abort", onAbort, { once: true });
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const response = await fetchImpl(url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });

          if (!response.ok) {
            const rawText = await response.text().catch(() => "");
            const safeBody = redactSecrets(rawText).slice(0, 240);
            lastError = redactSecrets(
              `OpenAI-compatible request failed (HTTP ${response.status})${
                safeBody ? `: ${safeBody}` : ""
              }`,
            );
            if (isRetryableStatus(response.status) && attempt < maxRetries) {
              const delayMs = Math.min(8_000, 500 * 2 ** attempt);
              options.onRetry?.({
                attempt: attempt + 1,
                status: response.status,
                delayMs,
              });
              await sleep(delayMs, request.signal);
              continue;
            }
            throw new Error(lastError);
          }

          const json = (await response.json()) as OpenAiChatResponse;
          if (json.error?.message) {
            throw new Error(
              redactSecrets(`Provider error: ${json.error.message}`),
            );
          }
          const choice = json.choices?.[0];
          const message = choice?.message;
          const toolCalls: AgentToolCallRequest[] = [];
          for (const [index, call] of (message?.tool_calls ?? []).entries()) {
            const name = call.function?.name?.trim();
            if (!name) continue;
            toolCalls.push({
              id: call.id?.trim() || `call_${request.turn}_${index + 1}`,
              name,
              arguments: parseToolArguments(call.function?.arguments ?? "{}"),
            });
          }

          const cacheRead = extractPromptCacheHitTokens(json.usage);
          return {
            output: message?.content?.trim() ?? "",
            ...(toolCalls.length > 0 ? { toolCalls } : {}),
            ...(choice?.finish_reason
              ? { finishReason: choice.finish_reason }
              : {}),
            usage: {
              inputTokens: json.usage?.prompt_tokens ?? 0,
              outputTokens: json.usage?.completion_tokens ?? 0,
              ...(cacheRead !== undefined
                ? { cacheReadInputTokens: cacheRead }
                : {}),
            },
          };
        } catch (error) {
          if (error instanceof Error && error.message === lastError) {
            throw error;
          }
          if (
            error instanceof Error &&
            (error.name === "AbortError" || error.message === "Aborted")
          ) {
            throw new Error(
              request.signal?.aborted
                ? "Aborted"
                : `OpenAI-compatible request timed out after ${timeoutMs} ms`,
            );
          }
          const message = error instanceof Error ? error.message : String(error);
          lastError = redactSecrets(message);
          // Network blips: retry like 5xx.
          if (attempt < maxRetries) {
            const delayMs = Math.min(8_000, 500 * 2 ** attempt);
            options.onRetry?.({
              attempt: attempt + 1,
              status: 0,
              delayMs,
            });
            await sleep(delayMs, request.signal);
            continue;
          }
          throw new Error(lastError);
        } finally {
          clearTimeout(timer);
          request.signal?.removeEventListener("abort", onAbort);
        }
      }
      throw new Error(lastError);
    },
  };
}

/**
 * Resolve DeepSeek-named env config.
 *
 * For OpenAI-compatible / Grok Build / custom `--api-key-env` switching, prefer
 * {@link resolveLiveProviderConfig} from `live-provider-config.ts` so all
 * live runners share one resolution path.
 */
export function resolveDeepSeekConfig(env: NodeJS.ProcessEnv = process.env): {
  apiKey: string | undefined;
  baseUrl: string;
  model: string;
} {
  return {
    apiKey: env.DEEPSEEK_API_KEY?.trim() || undefined,
    baseUrl: env.DEEPSEEK_BASE_URL?.trim() || DEFAULT_DEEPSEEK_BASE_URL,
    model: env.DEEPSEEK_MODEL?.trim() || DEFAULT_DEEPSEEK_MODEL,
  };
}

/**
 * Resolve OpenAI-compatible env with DeepSeek fallbacks (X11-D).
 * Prefer {@link resolveLiveProviderConfig} when the provider kind is known.
 */
export function resolveOpenAiCompatibleConfig(
  env: NodeJS.ProcessEnv = process.env,
): {
  apiKey: string | undefined;
  baseUrl: string;
  model: string;
  apiKeyEnvVar: string;
} {
  const apiKeyEnvVar = env.OPENAI_COMPAT_API_KEY?.trim()
    ? "OPENAI_COMPAT_API_KEY"
    : env.OPENAI_API_KEY?.trim()
      ? "OPENAI_API_KEY"
      : "DEEPSEEK_API_KEY";
  return {
    apiKey:
      env.OPENAI_COMPAT_API_KEY?.trim() ||
      env.OPENAI_API_KEY?.trim() ||
      env.DEEPSEEK_API_KEY?.trim() ||
      undefined,
    baseUrl:
      env.OPENAI_COMPAT_BASE_URL?.trim() ||
      env.OPENAI_BASE_URL?.trim() ||
      env.DEEPSEEK_BASE_URL?.trim() ||
      DEFAULT_DEEPSEEK_BASE_URL,
    model:
      env.OPENAI_COMPAT_MODEL?.trim() ||
      env.OPENAI_MODEL?.trim() ||
      env.DEEPSEEK_MODEL?.trim() ||
      DEFAULT_DEEPSEEK_MODEL,
    apiKeyEnvVar,
  };
}
