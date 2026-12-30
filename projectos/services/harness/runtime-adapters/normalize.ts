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
  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    durationMs === undefined &&
    totalCostUsd === undefined
  ) {
    return undefined;
  }
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(totalCostUsd !== undefined ? { totalCostUsd } : {}),
  };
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
      return [{ type: "text_delta", text }];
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
    return out;
  }

  if (type === "user") {
    const message = asRecord(event.message);
    const content = message?.content ?? event.content;
    return toolResultsFromContent(content).map((result) => ({
      type: "tool_result" as const,
      toolCallId: result.id,
      ...(result.output !== undefined ? { output: result.output } : {}),
      ...(result.isError ? { isError: true } : {}),
    }));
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
    const usage = usageFromUnknown(event.usage) ?? usageFromUnknown({
      input_tokens: asRecord(event.usage)?.input_tokens,
      output_tokens: asRecord(event.usage)?.output_tokens,
      duration_ms: asNumber(event.duration_ms),
      total_cost_usd: asNumber(event.total_cost_usd),
    });
    const enrichedUsage = usageFromUnknown({
      ...(usage ?? {}),
      duration_ms: usage?.durationMs ?? asNumber(event.duration_ms),
      total_cost_usd: usage?.totalCostUsd ?? asNumber(event.total_cost_usd),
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
    return out;
  }

  return [];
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
    return out;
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
    return [{ type: "text_delta", text }];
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
      return [{
        type: "tool_result",
        toolCallId: itemId,
        name,
        ...(output !== undefined ? { output } : {}),
        ...(failed ? { isError: true } : {}),
      }];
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
      // Emit both Path C diff_preview and legacy file_change for consumers.
      out.push({
        type: "diff_preview",
        path,
        kind,
        ...(diff ? { diff } : {}),
      });
      out.push({ type: "file_change", path, kind });
    }
    return out;
  }

  return [];
}
