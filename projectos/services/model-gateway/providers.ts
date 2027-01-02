import { z } from "zod";

import type {
  ModelApiFormat,
  ModelProfile,
  ResolvedModelProfile,
  ThinkingDepth,
} from "../../contracts/settings.js";
import type { ModelToolCall, ModelToolDefinition } from "../../contracts/model-gateway.js";
import { normalizeModelProfile } from "../../contracts/settings.js";
import { ProjectOSError } from "../../errors.js";
import { sanitizeErrorMessage } from "../../utils/sanitize-error-message.js";
import type { SecretStore } from "../../persistence/secret-store.js";
import {
  ProviderHttpError,
  ProviderRetryAbortedError,
  getProviderProxyDispatcher,
  isRetryableHttpStatus,
  isTransientProviderError,
  toActionableError,
  withProviderRetry,
  type ActionableError,
} from "../runtime-hygiene/index.js";
import type {
  OutboundBudgetGate,
  OutboundReservationAuditMeta,
} from "./outbound-budget.js";
import {
  consumeNdjsonResponse,
  consumeSseResponse,
  createStreamAccumulator,
  parseAnthropicSseEvent,
  parseOllamaNdjsonLine,
  parseOpenAiSseData,
} from "./streaming.js";

export interface ProviderImagePart {
  mimeType: "image/png" | "image/jpeg";
  base64: string;
}

export interface ProviderCompleteInput {
  systemPrompt?: string;
  userPrompt?: string;
  messages?: ProviderMessage[];
  tools?: ModelToolDefinition[];
  signal?: AbortSignal;
  maxOutputTokens?: number;
  thinkingDepth?: ThinkingDepth;
  images?: ProviderImagePart[];
  /** Opt-in: reserve one ledger slot before each HTTP attempt (incl. retries). */
  outboundBudget?: OutboundBudgetGate;
  /** Safe audit fields stamped onto each reservation (no secrets/prompts). */
  outboundBudgetMeta?: OutboundReservationAuditMeta;
}

export function buildOpenAiUserContent(
  text: string,
  images?: ProviderImagePart[],
): string | Array<Record<string, unknown>> {
  if (!images?.length) return text;
  return [
    { type: "text", text },
    ...images.map((image) => ({
      type: "image_url",
      image_url: {
        url: `data:${image.mimeType};base64,${image.base64}`,
      },
    })),
  ];
}

export function buildAnthropicUserContent(
  text: string,
  images?: ProviderImagePart[],
): string | Array<Record<string, unknown>> {
  if (!images?.length) return text;
  return [
    ...images.map((image) => ({
      type: "image",
      source: {
        type: "base64",
        media_type: image.mimeType,
        data: image.base64,
      },
    })),
    { type: "text", text },
  ];
}

export type ProviderMessage = {
  role: "user" | "assistant" | "tool";
  content: string;
  toolCalls?: ModelToolCall[];
  toolCallId?: string;
  /** Per-message images (tool screenshots forwarded as user turns). */
  images?: ProviderImagePart[];
};

export interface ProviderCompleteResult {
  output: string;
  reasoning?: string;
  finishReason?: string;
  toolCalls?: ModelToolCall[];
  inputTokens: number;
  outputTokens: number;
  /** Anthropic prompt-cache hit tokens (ephemeral), when reported. */
  cacheReadInputTokens?: number;
  /** Anthropic prompt-cache write tokens (ephemeral), when reported. */
  cacheCreationInputTokens?: number;
  /** False when the provider omitted usage. Tokens are then 0, not an estimate. */
  usageReported?: boolean;
  /**
   * Opt-in budget reservation id for the successful HTTP attempt that produced
   * this result (settled missing at fetch; gateway annotates by this id).
   */
  outboundReservationId?: string;
}

export interface ProviderStreamCompleteInput extends ProviderCompleteInput {
  /** Incremental text / reasoning / usage callbacks while the provider streams. */
  onDelta?: import("./streaming.js").ProviderStreamHandler;
}

export interface ModelProviderAdapter {
  complete(
    profile: ResolvedModelProfile,
    apiKey: string | undefined,
    input: ProviderCompleteInput,
  ): Promise<ProviderCompleteResult>;
  /**
   * Token-level streaming when the provider supports SSE / NDJSON.
   * Implementations must honour `input.signal` and keep `complete()` unchanged.
   */
  completeStream?(
    profile: ResolvedModelProfile,
    apiKey: string | undefined,
    input: ProviderStreamCompleteInput,
  ): Promise<ProviderCompleteResult>;
  listModels?(
    profile: ResolvedModelProfile,
    apiKey: string | undefined,
    outboundBudget?: OutboundBudgetGate,
  ): Promise<Array<{ id: string; name: string }>>;
  testConnection(
    profile: ResolvedModelProfile,
    apiKey: string | undefined,
    outboundBudget?: OutboundBudgetGate,
  ): Promise<{ ok: boolean; message?: string }>;
}

const PROVIDER_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

const OptionalTokenCountSchema = z.number().int().nonnegative().optional();

const OpenAiResponseSchema = z.object({
  choices: z.array(z.object({
    message: z.object({
      content: z.string().nullable().optional(),
      reasoning_content: z.string().nullable().optional(),
      reasoning: z.string().nullable().optional(),
      // A provider adds fields of its own (DeepSeek sends `index` on every tool call). The ones read
      // here are checked; the rest are ignored, or the whole reply was rejected as "invalid payload".
      tool_calls: z.array(z.object({
        id: z.string().min(1),
        type: z.literal("function"),
        function: z.object({
          name: z.string().min(1),
          arguments: z.string(),
        }),
      })).optional(),
    }),
    finish_reason: z.string().nullable().optional(),
  })).min(1),
  usage: z.object({
    prompt_tokens: OptionalTokenCountSchema,
    completion_tokens: OptionalTokenCountSchema,
  }).optional(),
});

const AnthropicResponseSchema = z.object({
  content: z.array(z.union([
    z.object({ type: z.literal("text"), text: z.string() }).passthrough(),
    z.object({
      type: z.literal("tool_use"),
      id: z.string().min(1),
      name: z.string().min(1),
      input: z.record(z.unknown()),
    }).passthrough(),
  ])),
  usage: z.object({
    input_tokens: OptionalTokenCountSchema,
    output_tokens: OptionalTokenCountSchema,
    cache_read_input_tokens: OptionalTokenCountSchema,
    cache_creation_input_tokens: OptionalTokenCountSchema,
  }).optional(),
});

const OllamaResponseSchema = z.object({
  message: z.object({
    content: z.string().optional(),
    tool_calls: z.array(z.object({
      id: z.string().min(1).optional(),
      function: z.object({
        name: z.string().min(1),
        arguments: z.union([z.string(), z.record(z.unknown())]),
      }),
    })).optional(),
  }),
  // Official /api/chat usage counters when the host reports them.
  prompt_eval_count: OptionalTokenCountSchema,
  eval_count: OptionalTokenCountSchema,
});

const OllamaModelsResponseSchema = z.object({
  models: z.array(z.object({ name: z.string().min(1) })),
});

export async function readResponseText(response: Response, signal?: AbortSignal): Promise<string> {
  if (!response.ok) {
    throw withActionableDetails(
      new ProjectOSError(
        "model_connection_failed",
        `Model provider request failed (HTTP ${response.status})`,
        {
          details: { httpStatus: response.status },
          cause: new ProviderHttpError(response.status),
        },
      ),
      new ProviderHttpError(response.status),
    );
  }
  const declaredLength = response.headers.get("content-length");
  if (
    declaredLength !== null &&
    /^\d+$/u.test(declaredLength) &&
    Number(declaredLength) > PROVIDER_MAX_RESPONSE_BYTES
  ) {
    throw providerResponseTooLarge();
  }
  if (!response.body) return "";

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  // An aborted read ends the stream early; the caller checks the signal and does not parse a part.
  const stop = () => { void reader.cancel().catch(() => undefined); };
  // The wait itself is raced against the deadline rather than trusting cancel() to release it. Against
  // the real provider a "120 s" deadline was once reported after 17 minutes (a replay of the same
  // request with a short deadline returned on time, so the cause was not established); a stream that
  // does not honour cancel would otherwise keep the caller waiting for as long as the provider likes.
  const aborted = new Promise<{ done: true; value: undefined }>((resolve) => {
    if (signal?.aborted) resolve({ done: true, value: undefined });
    else signal?.addEventListener("abort", () => resolve({ done: true, value: undefined }), { once: true });
  });
  if (signal?.aborted) stop();
  else signal?.addEventListener("abort", stop, { once: true });
  let pendingRead: Promise<unknown> | undefined;
  try {
    while (true) {
      const read = reader.read();
      pendingRead = read;
      const { done, value } = await Promise.race([read, aborted]);
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > PROVIDER_MAX_RESPONSE_BYTES) {
        throw providerResponseTooLarge();
      }
      chunks.push(value);
    }
  } finally {
    signal?.removeEventListener("abort", stop);
    // A read abandoned at the deadline settles later, once the stream is cancelled; it is not an error.
    void pendingRead?.catch(() => undefined);
    try {
      reader.releaseLock();
    } catch {
      // Still has a read waiting on a cancelled stream; the stream is being discarded anyway.
    }
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function providerResponseTooLarge(): ProjectOSError {
  return new ProjectOSError(
    "model_connection_failed",
    `Model provider response exceeded ${PROVIDER_MAX_RESPONSE_BYTES} bytes`,
  );
}

function parseProviderJson<Schema extends z.ZodTypeAny>(
  text: string,
  schema: Schema,
): z.output<Schema> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(text);
  } catch {
    // What the provider sent goes in the details, never in the message: "invalid JSON" alone cannot
    // tell an empty body from an error page from a cut-off reply.
    throw new ProjectOSError(
      "model_connection_failed",
      "Model provider returned invalid JSON",
      {
        details: {
          reason: text.trim() === "" ? "empty_body" : "invalid_json",
          bodyBytes: text.length,
          bodyStart: sanitizeErrorMessage(text.trim().slice(0, 200)),
        },
      },
    );
  }
  const parsed = schema.safeParse(decoded);
  if (!parsed.success) {
    throw new ProjectOSError(
      "model_connection_failed",
      "Model provider returned an invalid response payload",
    );
  }
  return parsed.data;
}

const PROVIDER_FETCH_TIMEOUT_MS = 120_000;
/** Total HTTP attempts including the first try (matches prior 1 + 2 transient retries). */
const PROVIDER_FETCH_MAX_ATTEMPTS = 3;
/** Cap Retry-After so eval / offline runs cannot hang on large provider values. */
const PROVIDER_FETCH_MAX_RETRY_AFTER_MS = 5_000;
const PROVIDER_FETCH_MAX_BACKOFF_MS = 2_000;

function isTransientProviderFetchError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const haystack = [
    error.name,
    error.message,
    error instanceof Error && "cause" in error && error.cause instanceof Error
      ? `${error.cause.name} ${error.cause.message}`
      : "",
  ]
    .join(" ")
    .toLowerCase();
  return (
    haystack.includes("terminated") ||
    haystack.includes("fetch failed") ||
    haystack.includes("other side closed") ||
    haystack.includes("econnreset") ||
    haystack.includes("econnrefused") ||
    haystack.includes("socket") ||
    haystack.includes("und_err_socket")
  );
}

function isProviderTransportRetryable(error: unknown): boolean {
  if (error instanceof ProviderRetryAbortedError) return false;
  if (error instanceof ProviderHttpError) return error.retryable;
  if (error instanceof ProjectOSError) {
    if (error.code === "model_timeout") return false;
  }
  if (error instanceof Error && error.message === "Model request cancelled") {
    return false;
  }
  return isTransientProviderFetchError(error) || isTransientProviderError(error);
}

function headerMapFromResponse(response: Response): Record<string, string> {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key] = value;
  });
  return headers;
}

function withActionableDetails(
  error: ProjectOSError,
  source: unknown = error,
): ProjectOSError {
  const actionable: ActionableError = toActionableError(source);
  return new ProjectOSError(error.code, error.message, {
    ...(error.cause !== undefined ? { cause: error.cause } : {}),
    ...(error.validationErrors
      ? { validationErrors: error.validationErrors }
      : {}),
    details: {
      ...(error.details ?? {}),
      actionable,
    },
  });
}

function projectOsErrorFromProviderHttp(error: ProviderHttpError): ProjectOSError {
  return withActionableDetails(
    new ProjectOSError(
      "model_connection_failed",
      `Model provider request failed (HTTP ${error.status})`,
      {
        cause: error,
        details: { httpStatus: error.status },
      },
    ),
    error,
  );
}

type FetchWithBudgetResult = {
  response: Response;
  reservationId?: string;
};

export type NetworkFailureKind = "dns" | "refused" | "unreachable" | "timeout" | "connection";

/**
 * What the network did, read from the error code the platform attached, so a person can be told
 * "could not reach the model" instead of the bare `fetch failed` that undici throws for all of it.
 * Undefined for anything that is not the network (a bad URL, a programming error).
 */
export function classifyNetworkFailure(error: unknown): NetworkFailureKind | undefined {
  if (!(error instanceof Error)) return undefined;
  const cause = "cause" in error && error.cause instanceof Error ? error.cause : undefined;
  const code = String((cause as { code?: unknown } | undefined)?.code ?? (error as { code?: unknown }).code ?? "");
  const text = `${error.message} ${cause?.message ?? ""}`.toLowerCase();
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || text.includes("getaddrinfo")) return "dns";
  if (code === "ECONNREFUSED") return "refused";
  if (code === "ENETUNREACH" || code === "EHOSTUNREACH" || code === "ENETDOWN") return "unreachable";
  if (code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT") return "timeout";
  if (code === "ECONNRESET" || code.startsWith("UND_ERR") || text.includes("fetch failed") || text.includes("other side closed")) {
    return "connection";
  }
  return undefined;
}

function unreachableError(url: string, error: unknown): Error {
  const kind = classifyNetworkFailure(error);
  if (!kind) return error instanceof Error ? error : new Error("Model request failed");
  let host = "the model provider";
  try { host = new URL(url).host; } catch { /* keep the generic name */ }
  return withActionableDetails(
    new ProjectOSError(
      "model_unreachable",
      `Model provider unreachable (${kind}): ${host}`,
      { cause: error, details: { kind, host } },
    ),
    error,
  );
}

const PROVIDER_BODY_RETRIES = 1;

function isUnreadableProviderBody(error: unknown): boolean {
  if (!(error instanceof ProjectOSError)) return false;
  const reason = (error.details as { reason?: unknown } | undefined)?.reason;
  return reason === "invalid_json" || reason === "empty_body";
}

/**
 * Read a reply's body within the same deadline as its headers, and ask again once when what came
 * back is not JSON at all (empty, an error page, cut off): that is the provider or a proxy failing,
 * not the model answering badly, and giving up there threw away a whole multi-call run. A reply that
 * is JSON of the wrong shape is not asked for again.
 */
async function withBodyRetry<T>(
  attempt: (readBody: (response: Response) => Promise<string>) => Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  for (let tries = 0; ; tries += 1) {
    const readBody = async (response: Response): Promise<string> => {
      const bodyAbort = new AbortController();
      const timer = setTimeout(() => bodyAbort.abort(), timeoutMs);
      const onCallerAbort = () => bodyAbort.abort();
      signal?.addEventListener("abort", onCallerAbort, { once: true });
      try {
        const text = await readResponseText(response, bodyAbort.signal);
        if (bodyAbort.signal.aborted) {
          if (signal?.aborted) throw new Error("Model request cancelled");
          throw new ProjectOSError(
            "model_timeout",
            `Model request timed out after ${timeoutMs / 1000}s`,
            { details: { seconds: timeoutMs / 1000 } },
          );
        }
        return text;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onCallerAbort);
      }
    };
    try {
      return await attempt(readBody);
    } catch (error) {
      if (tries < PROVIDER_BODY_RETRIES && isUnreadableProviderBody(error) && !signal?.aborted) continue;
      throw error;
    }
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = PROVIDER_FETCH_TIMEOUT_MS,
  signal?: AbortSignal,
  budget?: OutboundBudgetGate,
  budgetMeta?: OutboundReservationAuditMeta,
): Promise<FetchWithBudgetResult> {
  try {
    return await withProviderRetry(
      async () => {
        if (signal?.aborted) {
          throw new Error("Model request cancelled");
        }
        // One durable reservation per HTTP attempt (including transient retries).
        const reservationId = budget
          ? budget.reserve(budgetMeta).reservationId
          : undefined;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        const abort = () => controller.abort();
        signal?.addEventListener("abort", abort, { once: true });
        try {
          const dispatcher = getProviderProxyDispatcher(url);
          const response = await fetch(url, {
            ...init,
            signal: controller.signal,
            ...(dispatcher ? { dispatcher } : {}),
          } as RequestInit);

          if (!response.ok) {
            const providerHttp = new ProviderHttpError(
              response.status,
              `HTTP ${response.status}`,
              headerMapFromResponse(response),
            );
            if (budget && reservationId) {
              try {
                budget.settle(reservationId, {
                  status: isRetryableHttpStatus(response.status) ? "failed" : "ok",
                  usageStatus: "missing",
                  inputTokens: 0,
                  outputTokens: 0,
                });
              } catch {
                /* settle must not mask the HTTP error */
              }
            }
            throw providerHttp;
          }

          if (budget && reservationId) {
            budget.settle(reservationId, {
              status: "ok",
              usageStatus: "missing",
              inputTokens: 0,
              outputTokens: 0,
            });
          }
          return { response, ...(reservationId ? { reservationId } : {}) };
        } catch (error) {
          if (error instanceof ProviderHttpError) {
            throw error;
          }
          const cancelled = Boolean(signal?.aborted);
          if (budget && reservationId) {
            try {
              budget.settle(reservationId, {
                status: cancelled ? "cancelled" : "failed",
                usageStatus: "missing",
                inputTokens: 0,
                outputTokens: 0,
              });
            } catch {
              /* settle must not mask the transport error */
            }
          }
          if (error instanceof Error && error.name === "AbortError") {
            if (signal?.aborted) throw new Error("Model request cancelled");
            throw withActionableDetails(
              new ProjectOSError(
                "model_timeout",
                `Model request timed out after ${timeoutMs / 1000}s`,
                { details: { seconds: timeoutMs / 1000 } },
              ),
            );
          }
          // Caller abort must never burn further retry slots as "transient".
          if (signal?.aborted) {
            throw new Error("Model request cancelled");
          }
          throw error;
        } finally {
          clearTimeout(timeoutId);
          signal?.removeEventListener("abort", abort);
        }
      },
      {
        maxAttempts: PROVIDER_FETCH_MAX_ATTEMPTS,
        baseDelayMs: 200,
        maxDelayMs: PROVIDER_FETCH_MAX_BACKOFF_MS,
        maxRetryAfterMs: PROVIDER_FETCH_MAX_RETRY_AFTER_MS,
        ...(signal ? { signal } : {}),
        isRetryable: isProviderTransportRetryable,
      },
    );
  } catch (error) {
    if (error instanceof ProviderHttpError) {
      throw projectOsErrorFromProviderHttp(error);
    }
    if (error instanceof ProviderRetryAbortedError || signal?.aborted) {
      throw new Error("Model request cancelled");
    }
    if (error instanceof ProjectOSError) {
      throw error.details && "actionable" in error.details
        ? error
        : withActionableDetails(error);
    }
    throw unreachableError(url, error);
  }
}

function providerUsage(usage: {
  // Raw provider usage counters; either may be missing from a response.
  input?: number | undefined;
  output?: number | undefined;
} | undefined): Pick<ProviderCompleteResult, "inputTokens" | "outputTokens" | "usageReported"> {
  if (!usage) {
    return { inputTokens: 0, outputTokens: 0, usageReported: false };
  }
  return {
    inputTokens: usage.input ?? 0,
    outputTokens: usage.output ?? 0,
    usageReported: true,
  };
}

async function testProviderConnection(
  complete: () => Promise<ProviderCompleteResult>,
): Promise<{ ok: boolean; message?: string }> {
  try {
    await complete();
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Connection failed",
    };
  }
}

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/u, "");
}

export function openAiChatCompletionsUrl(baseUrl: string): string {
  const normalized = normalizeBaseUrl(baseUrl);
  if (normalized.endsWith("/chat/completions")) {
    return normalized;
  }
  if (normalized.endsWith("/v1")) {
    return `${normalized}/chat/completions`;
  }
  return `${normalized}/v1/chat/completions`;
}

export function anthropicMessagesUrl(baseUrl: string): string {
  const normalized = normalizeBaseUrl(baseUrl);
  if (normalized.endsWith("/messages")) {
    return normalized;
  }
  if (normalized.endsWith("/v1")) {
    return `${normalized}/messages`;
  }
  return `${normalized}/v1/messages`;
}

export function ollamaChatUrl(baseUrl: string): string {
  const normalized = normalizeBaseUrl(baseUrl);
  if (normalized.endsWith("/api/chat")) {
    return normalized;
  }
  return `${normalized}/api/chat`;
}

export function anthropicThinkingBudget(depth: ThinkingDepth): number {
  switch (depth) {
    case "low":
      return 1024;
    case "medium":
      return 4096;
    case "high":
      return 16000;
    default:
      return 4096;
  }
}

export function buildOpenAiChatBody(
  profile: ResolvedModelProfile,
  input: ProviderCompleteInput,
): Record<string, unknown> {
  const messages = input.messages
    ? [
        ...(input.systemPrompt
          ? [{ role: "system", content: input.systemPrompt }]
          : []),
        ...input.messages.map((message, index) => {
        const isLastUser =
          message.role === "user" && index === input.messages!.length - 1;
        const messageImages =
          message.role === "user"
            ? message.images?.length
              ? message.images
              : isLastUser
                ? input.images
                : undefined
            : undefined;
        return {
        role: message.role,
        content:
          message.role === "user" && messageImages?.length
            ? buildOpenAiUserContent(message.content, messageImages)
            : message.content,
        ...(message.toolCalls
          ? {
              tool_calls: message.toolCalls.map((toolCall) => ({
                id: toolCall.id,
                type: "function",
                function: {
                  name: toolCall.name,
                  arguments: toolCall.arguments,
                },
              })),
            }
          : {}),
        ...(message.toolCallId ? { tool_call_id: message.toolCallId } : {}),
      };
      }),
      ]
    : [
        ...(input.systemPrompt
          ? [{ role: "system", content: input.systemPrompt }]
          : []),
        {
          role: "user",
          content: buildOpenAiUserContent(input.userPrompt ?? "", input.images),
        },
      ];
  const body: Record<string, unknown> = {
    model: profile.model,
    messages,
    max_tokens: input.maxOutputTokens ?? 2048,
    temperature: 0.2,
  };
  if (input.tools?.length) body.tools = input.tools;
  if (
    input.thinkingDepth &&
    input.thinkingDepth !== "off" &&
    supportsOpenAiReasoningEffort(profile.model)
  ) {
    body.reasoning_effort = input.thinkingDepth;
  }
  // DeepSeek reasons by default and "off" used to change nothing: the model still spent its whole
  // output budget thinking (titles and digests were cut off at 64-400 tokens). It has an explicit switch.
  if (input.thinkingDepth === "off" && isDeepSeekEndpoint(profile.baseUrl)) {
    body.thinking = { type: "disabled" };
  }
  return body;
}

/** OpenAI-compatible chat body with `stream: true` (automatic prefix caching unchanged). */
export function buildOpenAiChatStreamBody(
  profile: ResolvedModelProfile,
  input: ProviderCompleteInput,
): Record<string, unknown> {
  return {
    ...buildOpenAiChatBody(profile, input),
    stream: true,
    stream_options: { include_usage: true },
  };
}

export function isDeepSeekEndpoint(baseUrl: string | undefined): boolean {
  try {
    return new URL(baseUrl ?? "").hostname.toLowerCase().endsWith("deepseek.com");
  } catch {
    return false;
  }
}

export function supportsOpenAiReasoningEffort(model: string): boolean {
  const normalized = model.toLowerCase();
  return (
    normalized.includes("o1") ||
    normalized.includes("o3") ||
    normalized.includes("o4") ||
    normalized.startsWith("gpt-5")
  );
}

export function buildAnthropicMessagesBody(
  profile: ResolvedModelProfile,
  input: ProviderCompleteInput,
): Record<string, unknown> {
  const sourceMessages = input.messages ?? [
    { role: "user" as const, content: input.userPrompt ?? "" },
  ];
  const lastUserIndex = (() => {
    for (let i = sourceMessages.length - 1; i >= 0; i -= 1) {
      if (sourceMessages[i]?.role === "user") return i;
    }
    return -1;
  })();
  const messages = sourceMessages.map((message, index) => {
    if (message.role === "assistant") {
      const content: Array<Record<string, unknown>> = [];
      if (message.content) content.push({ type: "text", text: message.content });
      for (const toolCall of message.toolCalls ?? []) {
        let inputValue: unknown = {};
        try {
          inputValue = JSON.parse(toolCall.arguments) as unknown;
        } catch {
          inputValue = {};
        }
        content.push({
          type: "tool_use",
          id: toolCall.id,
          name: toolCall.name,
          input: inputValue,
        });
      }
      return { role: "assistant", content };
    }
    if (message.role === "tool") {
      return {
        role: "user",
        content: [{
          type: "tool_result",
          tool_use_id: message.toolCallId,
          content: message.content,
        }],
      };
    }
    const messageImages =
      message.images?.length
        ? message.images
        : index === lastUserIndex
          ? input.images
          : undefined;
    return {
      role: "user",
      content:
        messageImages?.length
          ? buildAnthropicUserContent(message.content, messageImages)
          : message.content,
    };
  });
  const body: Record<string, unknown> = {
    model: profile.model,
    max_tokens: input.maxOutputTokens ?? 2048,
    messages,
  };
  if (input.systemPrompt) {
    // Stable system prefix with ephemeral cache_control so Anthropic can reuse it.
    body.system = [
      {
        type: "text",
        text: input.systemPrompt,
        cache_control: { type: "ephemeral" },
      },
    ];
  }
  if (input.tools?.length) body.tools = input.tools.map((tool) => ({
    name: tool.function.name,
    ...(tool.function.description ? { description: tool.function.description } : {}),
    input_schema: tool.function.parameters,
  }));
  if (
    input.thinkingDepth &&
    input.thinkingDepth !== "off" &&
    supportsAnthropicThinking(profile.model)
  ) {
    body.thinking = {
      type: "enabled",
      budget_tokens: anthropicThinkingBudget(input.thinkingDepth),
    };
  }
  return body;
}

/** Anthropic Messages body with `stream: true` (keeps ephemeral system cache_control). */
export function buildAnthropicMessagesStreamBody(
  profile: ResolvedModelProfile,
  input: ProviderCompleteInput,
): Record<string, unknown> {
  return {
    ...buildAnthropicMessagesBody(profile, input),
    stream: true,
  };
}

export function supportsAnthropicThinking(model: string): boolean {
  const normalized = model.toLowerCase();
  return normalized.includes("claude") && (
    normalized.includes("sonnet-4") ||
    normalized.includes("opus-4") ||
    normalized.includes("3-7") ||
    normalized.includes("thinking")
  );
}

export function extractOpenAiMessageParts(
  message:
    | {
        content?: string | null | undefined;
        reasoning_content?: string | null | undefined;
        reasoning?: string | null | undefined;
        tool_calls?: Array<{
          id: string;
          type: "function";
          function: { name: string; arguments: string };
        }> | undefined;
      }
    | undefined,
): {
  output: string;
  reasoning?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
} {
  const separated = separateLeadingThinkBlock(message?.content ?? "");
  // OpenAI-compatible providers disagree on the reasoning field name:
  // DeepSeek uses `reasoning_content`; K2Think/OpenRouter use `reasoning`.
  const providerReasoning = (
    message?.reasoning_content ??
    message?.reasoning ??
    ""
  ).trim();
  const reasoning = providerReasoning || separated.reasoning;
  return {
    output: separated.output,
    ...(reasoning ? { reasoning } : {}),
    ...(message?.tool_calls?.length ? { tool_calls: message.tool_calls } : {}),
  };
}

export function separateLeadingThinkBlock(content: string): {
  output: string;
  reasoning?: string;
} {
  const match = content.match(/^\s*<think>([\s\S]*?)<\/think>/iu);
  if (!match) {
    return { output: content.trim() };
  }
  const reasoning = match[1]?.trim() ?? "";
  const output = content.slice(match[0].length).trim();
  return {
    output,
    ...(reasoning ? { reasoning } : {}),
  };
}

export class OpenAiProviderAdapter implements ModelProviderAdapter {
  async complete(
    profile: ResolvedModelProfile,
    apiKey: string | undefined,
    input: ProviderCompleteInput,
  ): Promise<ProviderCompleteResult> {
    let reservationId: string | undefined;
    const body = await withBodyRetry(async (readBody) => {
      const fetched = await fetchWithTimeout(openAiChatCompletionsUrl(profile.baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(buildOpenAiChatBody(profile, input)),
    }, PROVIDER_FETCH_TIMEOUT_MS, input.signal, input.outboundBudget, input.outboundBudgetMeta);
      reservationId = fetched.reservationId;
      return parseProviderJson(await readBody(fetched.response), OpenAiResponseSchema);
    }, PROVIDER_FETCH_TIMEOUT_MS, input.signal);
    const choice = body.choices[0]!;
    const message = extractOpenAiMessageParts(choice.message);
    const toolCalls = message.tool_calls?.map((toolCall) => ({
      id: toolCall.id,
      name: toolCall.function.name,
      arguments: toolCall.function.arguments,
    }));
    return {
      ...message,
      ...(toolCalls?.length ? { toolCalls } : {}),
      ...(choice.finish_reason
        ? { finishReason: choice.finish_reason }
        : {}),
      ...providerUsage(body.usage
        ? { input: body.usage.prompt_tokens, output: body.usage.completion_tokens }
        : undefined),
      ...(reservationId ? { outboundReservationId: reservationId } : {}),
    };
  }

  async completeStream(
    profile: ResolvedModelProfile,
    apiKey: string | undefined,
    input: ProviderStreamCompleteInput,
  ): Promise<ProviderCompleteResult> {
    const fetched = await fetchWithTimeout(
      openAiChatCompletionsUrl(profile.baseUrl),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify(buildOpenAiChatStreamBody(profile, input)),
      },
      PROVIDER_FETCH_TIMEOUT_MS,
      input.signal,
      input.outboundBudget,
      input.outboundBudgetMeta,
    );
    const accumulator = createStreamAccumulator(input.onDelta);
    await consumeSseResponse(
      fetched.response,
      (event) => {
        for (const delta of parseOpenAiSseData(event.data)) {
          accumulator.handle(delta);
        }
      },
      input.signal,
    );
    const result = accumulator.result();
    return {
      output: result.output,
      ...(result.reasoning ? { reasoning: result.reasoning } : {}),
      ...(result.finishReason ? { finishReason: result.finishReason } : {}),
      inputTokens: result.usageReported ? result.inputTokens : 0,
      outputTokens: result.usageReported ? result.outputTokens : 0,
      usageReported: result.usageReported,
      ...(fetched.reservationId
        ? { outboundReservationId: fetched.reservationId }
        : {}),
    };
  }

  async testConnection(
    profile: ResolvedModelProfile,
    apiKey: string | undefined,
    outboundBudget?: OutboundBudgetGate,
  ): Promise<{ ok: boolean; message?: string }> {
    return testProviderConnection(() =>
      this.complete(profile, apiKey, {
        userPrompt: "Reply with OK",
        maxOutputTokens: 8,
        ...(outboundBudget ? { outboundBudget } : {}),
      }),
    );
  }
}

export class AnthropicProviderAdapter implements ModelProviderAdapter {
  async complete(
    profile: ResolvedModelProfile,
    apiKey: string | undefined,
    input: ProviderCompleteInput,
  ): Promise<ProviderCompleteResult> {
    let reservationId: string | undefined;
    const body = await withBodyRetry(async (readBody) => {
      const fetched = await fetchWithTimeout(anthropicMessagesUrl(profile.baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
        ...(apiKey ? { "x-api-key": apiKey } : {}),
      },
      body: JSON.stringify(buildAnthropicMessagesBody(profile, input)),
    }, PROVIDER_FETCH_TIMEOUT_MS, input.signal, input.outboundBudget, input.outboundBudgetMeta);
      reservationId = fetched.reservationId;
      return parseProviderJson(await readBody(fetched.response), AnthropicResponseSchema);
    }, PROVIDER_FETCH_TIMEOUT_MS, input.signal);
    const output = body.content
      .filter((part): part is { type: "text"; text: string } => part.type === "text")
      .map((part) => part.text)
      .join("");
    const toolCalls = body.content
      .filter((part): part is {
        type: "tool_use";
        id: string;
        name: string;
        input: Record<string, unknown>;
      } => part.type === "tool_use")
      .map((part) => ({
        id: part.id,
        name: part.name,
        arguments: JSON.stringify(part.input),
      }));
    return {
      output,
      ...(toolCalls.length ? { toolCalls } : {}),
      ...providerUsage(body.usage
        ? { input: body.usage.input_tokens, output: body.usage.output_tokens }
        : undefined),
      ...(body.usage?.cache_read_input_tokens !== undefined
        ? { cacheReadInputTokens: body.usage.cache_read_input_tokens }
        : {}),
      ...(body.usage?.cache_creation_input_tokens !== undefined
        ? { cacheCreationInputTokens: body.usage.cache_creation_input_tokens }
        : {}),
      ...(reservationId ? { outboundReservationId: reservationId } : {}),
    };
  }

  async completeStream(
    profile: ResolvedModelProfile,
    apiKey: string | undefined,
    input: ProviderStreamCompleteInput,
  ): Promise<ProviderCompleteResult> {
    const fetched = await fetchWithTimeout(
      anthropicMessagesUrl(profile.baseUrl),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "anthropic-version": "2023-06-01",
          ...(apiKey ? { "x-api-key": apiKey } : {}),
        },
        body: JSON.stringify(buildAnthropicMessagesStreamBody(profile, input)),
      },
      PROVIDER_FETCH_TIMEOUT_MS,
      input.signal,
      input.outboundBudget,
      input.outboundBudgetMeta,
    );
    const accumulator = createStreamAccumulator(input.onDelta);
    await consumeSseResponse(
      fetched.response,
      (event) => {
        for (const delta of parseAnthropicSseEvent(event.event, event.data)) {
          accumulator.handle(delta);
        }
      },
      input.signal,
    );
    const result = accumulator.result();
    return {
      output: result.output,
      ...(result.reasoning ? { reasoning: result.reasoning } : {}),
      ...(result.finishReason ? { finishReason: result.finishReason } : {}),
      inputTokens: result.usageReported ? result.inputTokens : 0,
      outputTokens: result.usageReported ? result.outputTokens : 0,
      ...(result.cacheReadInputTokens !== undefined
        ? { cacheReadInputTokens: result.cacheReadInputTokens }
        : {}),
      ...(result.cacheCreationInputTokens !== undefined
        ? { cacheCreationInputTokens: result.cacheCreationInputTokens }
        : {}),
      usageReported: result.usageReported,
      ...(fetched.reservationId
        ? { outboundReservationId: fetched.reservationId }
        : {}),
    };
  }

  async testConnection(
    profile: ResolvedModelProfile,
    apiKey: string | undefined,
    outboundBudget?: OutboundBudgetGate,
  ): Promise<{ ok: boolean; message?: string }> {
    return testProviderConnection(() =>
      this.complete(profile, apiKey, {
        userPrompt: "Reply with OK",
        maxOutputTokens: 8,
        ...(outboundBudget ? { outboundBudget } : {}),
      }),
    );
  }
}

function buildOllamaChatPayload(
  profile: ResolvedModelProfile,
  input: ProviderCompleteInput,
  stream: boolean,
): Record<string, unknown> {
  return {
    model: profile.model,
    stream,
    messages: [
      ...(input.systemPrompt
        ? [{ role: "system", content: input.systemPrompt }]
        : []),
      ...(input.messages
        ? input.messages.map((message) => ({
            role: message.role,
            content: message.content,
            ...(message.toolCalls
              ? {
                  tool_calls: message.toolCalls.map((toolCall) => ({
                    id: toolCall.id,
                    type: "function",
                    function: {
                      name: toolCall.name,
                      arguments: toolCall.arguments,
                    },
                  })),
                }
              : {}),
            ...(message.toolCallId ? { tool_call_id: message.toolCallId } : {}),
          }))
        : [{ role: "user" as const, content: input.userPrompt ?? "" }]),
    ],
    ...(input.tools?.length ? { tools: input.tools } : {}),
  };
}

export class OllamaProviderAdapter implements ModelProviderAdapter {
  async complete(
    profile: ResolvedModelProfile,
    _apiKey: string | undefined,
    input: ProviderCompleteInput,
  ): Promise<ProviderCompleteResult> {
    let reservationId: string | undefined;
    const body = await withBodyRetry(async (readBody) => {
      const fetched = await fetchWithTimeout(ollamaChatUrl(profile.baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildOllamaChatPayload(profile, input, false)),
    }, PROVIDER_FETCH_TIMEOUT_MS, input.signal, input.outboundBudget, input.outboundBudgetMeta);
      reservationId = fetched.reservationId;
      return parseProviderJson(await readBody(fetched.response), OllamaResponseSchema);
    }, PROVIDER_FETCH_TIMEOUT_MS, input.signal);
    const output = body.message.content ?? "";
    const hasUsage =
      body.prompt_eval_count !== undefined || body.eval_count !== undefined;
    return {
      output,
      ...(body.message.tool_calls?.length
        ? {
          toolCalls: body.message.tool_calls.map((toolCall, index) => ({
              id: toolCall.id ?? `ollama_${toolCall.function.name}_${index}`,
              name: toolCall.function.name,
              arguments: typeof toolCall.function.arguments === "string"
                ? toolCall.function.arguments
                : JSON.stringify(toolCall.function.arguments),
            })),
          }
        : {}),
      ...providerUsage(
        hasUsage
          ? { input: body.prompt_eval_count, output: body.eval_count }
          : undefined,
      ),
      ...(reservationId ? { outboundReservationId: reservationId } : {}),
    };
  }

  async completeStream(
    profile: ResolvedModelProfile,
    _apiKey: string | undefined,
    input: ProviderStreamCompleteInput,
  ): Promise<ProviderCompleteResult> {
    const fetched = await fetchWithTimeout(
      ollamaChatUrl(profile.baseUrl),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildOllamaChatPayload(profile, input, true)),
      },
      PROVIDER_FETCH_TIMEOUT_MS,
      input.signal,
      input.outboundBudget,
      input.outboundBudgetMeta,
    );
    const accumulator = createStreamAccumulator(input.onDelta);
    await consumeNdjsonResponse(
      fetched.response,
      (line) => {
        for (const delta of parseOllamaNdjsonLine(line)) {
          accumulator.handle(delta);
        }
      },
      input.signal,
    );
    const result = accumulator.result();
    return {
      output: result.output,
      ...(result.reasoning ? { reasoning: result.reasoning } : {}),
      ...(result.finishReason ? { finishReason: result.finishReason } : {}),
      inputTokens: result.usageReported ? result.inputTokens : 0,
      outputTokens: result.usageReported ? result.outputTokens : 0,
      usageReported: result.usageReported,
      ...(fetched.reservationId
        ? { outboundReservationId: fetched.reservationId }
        : {}),
    };
  }

  async listModels(
    profile: ResolvedModelProfile,
    _apiKey: string | undefined,
    outboundBudget?: OutboundBudgetGate,
  ): Promise<Array<{ id: string; name: string }>> {
    const body = await withBodyRetry(async (readBody) => {
      const { response } = await fetchWithTimeout(
        `${normalizeBaseUrl(profile.baseUrl)}/api/tags`,
        { method: "GET" },
        PROVIDER_FETCH_TIMEOUT_MS,
        undefined,
        outboundBudget,
      );
      return parseProviderJson(await readBody(response), OllamaModelsResponseSchema);
    }, PROVIDER_FETCH_TIMEOUT_MS, undefined);
    return body.models.map((model) => ({
      id: model.name,
      name: model.name,
    }));
  }

  async testConnection(
    profile: ResolvedModelProfile,
    apiKey: string | undefined,
    outboundBudget?: OutboundBudgetGate,
  ): Promise<{ ok: boolean; message?: string }> {
    return testProviderConnection(() =>
      this.complete(profile, apiKey, {
        userPrompt: "Reply with OK",
        maxOutputTokens: 8,
        ...(outboundBudget ? { outboundBudget } : {}),
      }),
    );
  }
}

export function createProviderAdapter(
  apiFormat: ModelApiFormat,
): ModelProviderAdapter {
  if (apiFormat === "anthropic_messages") {
    return new AnthropicProviderAdapter();
  }
  if (apiFormat === "ollama_chat") {
    return new OllamaProviderAdapter();
  }
  return new OpenAiProviderAdapter();
}

export function resolveProfileForGateway(profile: ModelProfile): ResolvedModelProfile {
  return normalizeModelProfile(profile);
}

export function apiKeyRequired(apiFormat: ModelApiFormat): boolean {
  return apiFormat !== "ollama_chat";
}

export async function resolveApiKey(
  secretStore: SecretStore,
  profile: ResolvedModelProfile,
): Promise<string | undefined> {
  if (!apiKeyRequired(profile.apiFormat)) {
    return undefined;
  }
  if (!profile.apiKeyRef) {
    return undefined;
  }
  return secretStore.get(profile.apiKeyRef);
}
