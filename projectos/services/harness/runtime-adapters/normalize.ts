import type { RuntimeStreamEvent, RuntimeUsage } from "./types.js";

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function promptCacheHitFromUnknown(record: Record<string, unknown>): number | undefined {
  return (
    asNumber(record.cache_read_input_tokens) ??
    asNumber(record.cacheReadInputTokens) ??
    asNumber(record.prompt_cache_hit_tokens) ??
    asNumber(record.promptCacheHitTokens) ??
    asNumber(record.cached_tokens) ??
    asNumber(record.cachedTokens) ??
    asNumber(asRecord(record.prompt_tokens_details)?.cached_tokens) ??
    asNumber(asRecord(record.promptTokensDetails)?.cachedTokens)
  );
}

function usageFromUnknown(value: unknown): RuntimeUsage | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const inputTokens =
    asNumber(record.input_tokens) ?? asNumber(record.inputTokens);
  const outputTokens =
    asNumber(record.output_tokens) ?? asNumber(record.outputTokens);
  const durationMs =
    asNumber(record.duration_ms) ?? asNumber(record.durationMs);
  const totalCostUsd =
    asNumber(record.total_cost_usd) ?? asNumber(record.totalCostUsd);
  const promptCacheHitTokens = promptCacheHitFromUnknown(record);
  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    durationMs === undefined &&
    totalCostUsd === undefined &&
    promptCacheHitTokens === undefined
  ) {
    return undefined;
  }
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(totalCostUsd !== undefined ? { totalCostUsd } : {}),
    ...(promptCacheHitTokens !== undefined ? { promptCacheHitTokens } : {}),
  };
}

/**
 * Emit V10-3 flagship aliases alongside legacy event names so consumers can
 * subscribe to `assistant_delta` / `tool_end` / `file_diff` without breaking
 * existing `text_delta` / `tool_result` / `diff_preview` listeners.
 */
export function withFlagshipAliases(
  events: readonly RuntimeStreamEvent[],
): RuntimeStreamEvent[] {
  const out: RuntimeStreamEvent[] = [];
  for (const event of events) {
    out.push(event);
    if (event.type === "text_delta") {
      out.push({ type: "assistant_delta", text: event.text });
    } else if (event.type === "tool_result") {
      out.push({
        type: "tool_end",
        toolCallId: event.toolCallId,
        ...(event.name !== undefined ? { name: event.name } : {}),
        ...(event.output !== undefined ? { output: event.output } : {}),
        ...(event.isError ? { isError: true } : {}),
      });
    } else if (event.type === "diff_preview") {
      out.push({
        type: "file_diff",
        path: event.path,
        kind: event.kind,
        ...(event.diff ? { diff: event.diff } : {}),
      });
    }
  }
  return out;
}

function textFromContentBlocks(content: unknown): string[] {
  if (typeof content === "string" && content) return [content];
  if (!Array.isArray(content)) return [];
  const texts: string[] = [];
  for (const block of content) {
    const record = asRecord(block);
    if (!record) continue;
    const type = asString(record.type);
    if (type === "text" && typeof record.text === "string" && record.text) {
      texts.push(record.text);
    }
  }
  return texts;
}

function thinkingFromContentBlocks(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  const texts: string[] = [];
  for (const block of content) {
    const record = asRecord(block);
    if (!record) continue;
    const type = asString(record.type);
    if (
      (type === "thinking" || type === "reasoning") &&
      typeof record.thinking === "string" &&
      record.thinking
    ) {
      texts.push(record.thinking);
    } else if (
      (type === "thinking" || type === "reasoning") &&
      typeof record.text === "string" &&
      record.text
    ) {
      texts.push(record.text);
    }
  }
  return texts;
}

function toolUsesFromContent(content: unknown): Array<{
  id: string;
  name: string;
  input?: unknown;
}> {
  if (!Array.isArray(content)) return [];
  const tools: Array<{ id: string; name: string; input?: unknown }> = [];
  for (const block of content) {
    const record = asRecord(block);
    if (!record || asString(record.type) !== "tool_use") continue;
    const id = asString(record.id) ?? asString(record.tool_use_id);
    const name = asString(record.name);
    if (!id || !name) continue;
    tools.push({
      id,
      name,
      ...(record.input !== undefined ? { input: record.input } : {}),
    });
  }
  return tools;
}

function toolResultsFromContent(content: unknown): Array<{
  id: string;
  output?: string;
  isError?: boolean;
}> {
  if (!Array.isArray(content)) return [];
  const results: Array<{ id: string; output?: string; isError?: boolean }> = [];
  for (const block of content) {
    const record = asRecord(block);
    if (!record || asString(record.type) !== "tool_result") continue;
    const id = asString(record.tool_use_id) ?? asString(record.toolUseId) ?? asString(record.id);
    if (!id) continue;
    const output =
      typeof record.content === "string"
        ? record.content
        : Array.isArray(record.content)
          ? textFromContentBlocks(record.content).join("\n")
          : undefined;
    results.push({
      id,
      ...(output !== undefined ? { output } : {}),
      ...(record.is_error === true || record.isError === true
        ? { isError: true }
        : {}),
    });
  }
  return results;
}

/**
 * Map one Claude Code `stream-json` NDJSON object into normalized runtime events.
 */
export function normalizeClaudeCodeEvent(raw: unknown): RuntimeStreamEvent[] {
  const event = asRecord(raw);
  if (!event) return [];
  const type = asString(event.type);
  if (!type) return [];

  if (type === "stream_event") {
    const inner = asRecord(event.event);
    if (!inner) return [];
    const innerType = asString(inner.type);
    if (innerType === "content_block_delta") {
      const delta = asRecord(inner.delta);
      const text = asString(delta?.text) ?? asString(delta?.thinking);
      if (!text) return [];
      if (asString(delta?.type) === "thinking_delta") {
        return [{ type: "reasoning_delta", text }];
      }
      return withFlagshipAliases([{ type: "text_delta", text }]);
    }
    return [];
  }

  if (type === "assistant") {
    const message = asRecord(event.message);
    const content = message?.content ?? event.content;
    const out: RuntimeStreamEvent[] = [];
    for (const text of thinkingFromContentBlocks(content)) {
      out.push({ type: "reasoning_delta", text });
    }
    for (const text of textFromContentBlocks(content)) {
      out.push({ type: "text_delta", text });
    }
    for (const tool of toolUsesFromContent(content)) {
      out.push({
        type: "tool_start",
        toolCallId: tool.id,
        name: tool.name,
        ...(tool.input !== undefined ? { input: tool.input } : {}),
      });
    }
    return withFlagshipAliases(out);
  }

  if (type === "user") {
    const message = asRecord(event.message);
    const content = message?.content ?? event.content;
    return withFlagshipAliases(
      toolResultsFromContent(content).map((result) => ({
        type: "tool_result" as const,
        toolCallId: result.id,
        ...(result.output !== undefined ? { output: result.output } : {}),
        ...(result.isError ? { isError: true } : {}),
      })),
    );
  }

  if (type === "system") {
    const subtype = asString(event.subtype);
    const sessionId =
      asString(event.session_id) ?? asString(event.sessionId);
    const out: RuntimeStreamEvent[] = [];
    if (subtype === "init" && sessionId) {
      out.push({ type: "session_id", sessionId });
    }
    if (subtype === "permission_denied") {
      out.push({
        type: "error",
        message: asString(event.message) || "Claude Code denied a tool call",
        fatal: false,
      });
    }
    return out;
  }

  // Mid-run permission / control requests (permission-mode interact / ACP bridge).
  if (
    type === "control_request" ||
    type === "permission_request" ||
    type === "can_use_tool"
  ) {
    const requestId =
      asString(event.request_id) ??
      asString(event.requestId) ??
      asString(event.id) ??
      `approval_${Date.now()}`;
    const toolName =
      asString(event.tool_name) ??
      asString(event.toolName) ??
      asString(asRecord(event.tool_use)?.name) ??
      asString(asRecord(event.request)?.tool_name) ??
      "tool";
    const input =
      event.input ??
      asRecord(event.tool_use)?.input ??
      asRecord(event.request)?.input;
    const reason = asString(event.reason) ?? asString(event.message);
    return [{
      type: "approval_request",
      requestId,
      toolName,
      ...(input !== undefined ? { input } : {}),
      ...(reason ? { reason } : {}),
    }];
  }

  if (type === "result") {
    const isError = event.is_error === true || asString(event.subtype) === "error";
    const resultText = asString(event.result);
    const sessionId =
      asString(event.session_id) ?? asString(event.sessionId);
    const usageRecord = asRecord(event.usage);
    const usage = usageFromUnknown(event.usage) ?? usageFromUnknown({
      input_tokens: usageRecord?.input_tokens,
      output_tokens: usageRecord?.output_tokens,
      duration_ms: asNumber(event.duration_ms),
      total_cost_usd: asNumber(event.total_cost_usd),
      cache_read_input_tokens: usageRecord?.cache_read_input_tokens,
      prompt_cache_hit_tokens: usageRecord?.prompt_cache_hit_tokens,
    });
    const enrichedUsage = usageFromUnknown({
      input_tokens: usage?.inputTokens,
      output_tokens: usage?.outputTokens,
      duration_ms: usage?.durationMs ?? asNumber(event.duration_ms),
      total_cost_usd: usage?.totalCostUsd ?? asNumber(event.total_cost_usd),
      prompt_cache_hit_tokens: usage?.promptCacheHitTokens,
      cache_read_input_tokens:
        usage?.promptCacheHitTokens ??
        asNumber(usageRecord?.cache_read_input_tokens),
    });
    const out: RuntimeStreamEvent[] = [];
    if (sessionId) out.push({ type: "session_id", sessionId });
    if (enrichedUsage) out.push({ type: "usage", usage: enrichedUsage });
    if (isError) {
      out.push({
        type: "error",
        message: resultText || asString(event.error) || "Claude Code reported an error result",
        fatal: true,
      });
    }
    out.push({
      type: "done",
      ...(resultText ? { result: resultText } : {}),
      ...(enrichedUsage ? { usage: enrichedUsage } : {}),
      ...(sessionId ? { sessionId } : {}),
    });
    return withFlagshipAliases(out);
  }

  return withFlagshipAliases([]);
}

function mapFileChangeKind(kind: unknown): "add" | "update" | "delete" | undefined {
  if (kind === "add" || kind === "create") return "add";
  if (kind === "delete" || kind === "remove") return "delete";
  if (kind === "update" || kind === "modify" || kind === "change") return "update";
  return undefined;
}

/**
 * Map one Codex `exec --json` NDJSON object into normalized runtime events.
 */
export function normalizeCodexEvent(raw: unknown): RuntimeStreamEvent[] {
  const event = asRecord(raw);
  if (!event) return [];
  const type = asString(event.type);
  if (!type) return [];

  if (type === "thread.started") {
    const sessionId =
      asString(event.thread_id) ?? asString(event.threadId) ?? asString(event.session_id);
    if (!sessionId) return [];
    return [{ type: "session_id", sessionId }];
  }

  if (type === "error") {
    const message = asString(event.message) || "Codex reported an error";
    // Transient reconnect notices are non-fatal.
    const fatal = !/reconnect/i.test(message);
    return [{ type: "error", message, fatal }];
  }

  if (type === "turn.failed") {
    const error = asRecord(event.error);
    return [{
      type: "error",
      message: asString(error?.message) || "Codex turn failed",
      fatal: true,
    }];
  }

  if (type === "turn.completed") {
    const usage = usageFromUnknown(event.usage);
    const out: RuntimeStreamEvent[] = [];
    if (usage) out.push({ type: "usage", usage });
    out.push({
      type: "done",
      ...(usage ? { usage } : {}),
    });
    return withFlagshipAliases(out);
  }

  if (
    type === "permission_request" ||
    type === "approval_request" ||
    type === "item.permission_request"
  ) {
    const requestId =
      asString(event.request_id) ??
      asString(event.id) ??
      `approval_${Date.now()}`;
    const toolName =
      asString(event.tool) ?? asString(event.tool_name) ?? "tool";
    const reason = asString(event.reason);
    return [{
      type: "approval_request",
      requestId,
      toolName,
      ...(event.input !== undefined ? { input: event.input } : {}),
      ...(reason ? { reason } : {}),
    }];
  }

  if (
    type !== "item.started" &&
    type !== "item.updated" &&
    type !== "item.completed"
  ) {
    return [];
  }

  const item = asRecord(event.item);
  if (!item) return [];
  const itemType = asString(item.type);
  const itemId = asString(item.id) ?? "item";

  if (itemType === "agent_message") {
    const text = asString(item.text);
    if (!text || type !== "item.completed") return [];
    return withFlagshipAliases([{ type: "text_delta", text }]);
  }

  if (itemType === "reasoning") {
    const text = asString(item.text);
    if (!text || type !== "item.completed") return [];
    return [{ type: "reasoning_delta", text }];
  }

  if (itemType === "command_execution" || itemType === "mcp_tool_call") {
    const name =
      itemType === "mcp_tool_call"
        ? `${asString(item.server) ?? "mcp"}:${asString(item.tool) ?? "tool"}`
        : "command_execution";
    if (type === "item.started") {
      return [{
        type: "tool_start",
        toolCallId: itemId,
        name,
        input:
          itemType === "command_execution"
            ? { command: item.command }
            : { arguments: item.arguments },
      }];
    }
    if (type === "item.completed") {
      const output =
        itemType === "command_execution"
          ? asString(item.aggregated_output)
          : undefined;
      const failed =
        asString(item.status) === "failed" ||
        (typeof item.exit_code === "number" && item.exit_code !== 0) ||
        item.error != null;
      return withFlagshipAliases([{
        type: "tool_result",
        toolCallId: itemId,
        name,
        ...(output !== undefined ? { output } : {}),
        ...(failed ? { isError: true } : {}),
      }]);
    }
    return [];
  }

  if (itemType === "file_change" && type === "item.completed") {
    const changes = Array.isArray(item.changes) ? item.changes : [];
    const out: RuntimeStreamEvent[] = [];
    for (const change of changes) {
      const record = asRecord(change);
      if (!record) continue;
      const path = asString(record.path);
      const kind = mapFileChangeKind(record.kind);
      if (!path || !kind) continue;
      const diff = asString(record.diff) ?? asString(record.patch);
      // Emit Path C diff_preview, V10 file_diff, and legacy file_change.
      out.push({
        type: "diff_preview",
        path,
        kind,
        ...(diff ? { diff } : {}),
      });
      out.push({ type: "file_change", path, kind });
    }
    return withFlagshipAliases(out);
  }

  return [];
}

/**
 * Map one ACP `session/update` notification params object into normalized events.
 */
export function normalizeAcpEvent(params: unknown): RuntimeStreamEvent[] {
  const record = asRecord(params);
  if (!record) return [];
  const update = asRecord(record.update) ?? record;
  const kind =
    asString(update.sessionUpdate) ??
    asString(update.session_update) ??
    asString(update.type) ??
    asString(record.sessionUpdate);
  const out: RuntimeStreamEvent[] = [];

  if (
    kind === "agent_message_chunk" ||
    kind === "agent_message" ||
    kind === "message_chunk"
  ) {
    const content = asRecord(update.content) ?? asRecord(record.content);
    const text =
      asString(content?.text) ??
      asString(update.text) ??
      asString(record.text);
    if (text) out.push({ type: "text_delta", text });
    return withFlagshipAliases(out);
  }

  if (kind === "agent_thought_chunk" || kind === "thought_chunk") {
    const content = asRecord(update.content) ?? asRecord(record.content);
    const text =
      asString(content?.text) ??
      asString(update.text) ??
      asString(record.text);
    if (text) out.push({ type: "reasoning_delta", text });
    return out;
  }

  if (kind === "tool_call" || kind === "tool_call_start") {
    const toolCallId =
      asString(update.toolCallId) ??
      asString(update.tool_call_id) ??
      asString(update.id) ??
      "tool";
    const name =
      asString(update.title) ??
      asString(update.toolName) ??
      asString(update.name) ??
      "tool";
    out.push({
      type: "tool_start",
      toolCallId,
      name,
      ...(update.rawInput !== undefined
        ? { input: update.rawInput }
        : update.input !== undefined
          ? { input: update.input }
          : {}),
    });
    return out;
  }

  if (kind === "tool_call_update" || kind === "tool_call_result") {
    const toolCallId =
      asString(update.toolCallId) ??
      asString(update.tool_call_id) ??
      asString(update.id) ??
      "tool";
    const status = asString(update.status);
    const isError = status === "failed" || status === "error";
    const content = Array.isArray(update.content)
      ? update.content
          .map((block) => asString(asRecord(block)?.text) ?? "")
          .filter(Boolean)
          .join("\n")
      : asString(update.content);
    out.push({
      type: "tool_result",
      toolCallId,
      ...(content ? { output: content } : {}),
      ...(isError ? { isError: true } : {}),
    });
    return withFlagshipAliases(out);
  }

  if (kind === "diff" || kind === "file_edit" || kind === "diff_preview") {
    const path =
      asString(update.path) ??
      asString(update.file) ??
      asString(record.path) ??
      "unknown";
    const diff = asString(update.diff) ?? asString(update.patch);
    out.push({
      type: "diff_preview",
      path,
      kind: "update",
      ...(diff ? { diff } : {}),
    });
    return withFlagshipAliases(out);
  }

  if (kind === "usage_update" || kind === "usage") {
    const usage = usageFromUnknown(update.usage ?? update);
    if (usage) out.push({ type: "usage", usage });
    return out;
  }

  if (
    kind === "progress" ||
    kind === "status" ||
    kind === "agent_progress" ||
    kind === "$/progress"
  ) {
    const message =
      asString(update.message) ??
      asString(update.text) ??
      asString(record.message) ??
      asString(record.text) ??
      "progress";
    const percent =
      asNumber(update.percent) ??
      asNumber(update.percentage) ??
      asNumber(record.percent);
    out.push({
      type: "progress",
      message,
      ...(percent !== undefined ? { percent } : {}),
      code: kind,
    });
    return out;
  }

  return out;
}
