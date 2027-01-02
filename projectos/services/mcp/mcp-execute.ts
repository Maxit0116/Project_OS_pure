import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

import type { ModelToolCall } from "../../contracts/model-gateway.js";
import type { ModelToolExecutionResult } from "../model-gateway/gateway.js";
import type { ProviderImagePart } from "../model-gateway/providers.js";
import { redactText } from "../model-gateway/redaction.js";
import { parseMcpToolName } from "./mcp-names.js";

export const MCP_TOOL_RESULT_MAX_CHARS = 32_000;
/** Cap screenshot payload size so tool loops stay within provider limits. */
export const MCP_TOOL_IMAGE_MAX_BASE64_CHARS = 6_000_000;
export const MCP_TOOL_IMAGE_MAX_COUNT = 2;

export async function executeMcpToolCall(input: {
  call: ModelToolCall;
  getClient: (serverId: string) => Promise<Client>;
  signal?: AbortSignal | undefined;
}): Promise<ModelToolExecutionResult> {
  const parsed = parseMcpToolName(input.call.name);
  if (!parsed) {
    return {
      isError: true,
      content: `Invalid MCP tool name '${input.call.name}'`,
    };
  }
  if (input.signal?.aborted) {
    return { isError: true, content: "MCP tool call was cancelled" };
  }

  let args: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(input.call.arguments) as unknown;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      return { isError: true, content: "Tool arguments must be a JSON object" };
    }
    args = raw as Record<string, unknown>;
  } catch (error) {
    return {
      isError: true,
      content: `Invalid tool arguments JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  try {
    const client = await input.getClient(parsed.serverId);
    const result = await client.callTool(
      { name: parsed.toolName, arguments: args },
      undefined,
      input.signal ? { signal: input.signal } : undefined,
    );
    const parsedResult = parseMcpToolResult(result);
    const truncated = parsedResult.text.length > MCP_TOOL_RESULT_MAX_CHARS;
    const clipped = truncated
      ? `${parsedResult.text.slice(0, MCP_TOOL_RESULT_MAX_CHARS)}\n…[truncated]`
      : parsedResult.text;
    const redacted = redactText(clipped, "secrets_and_paths");
    const isError = "isError" in result && result.isError === true;
    return {
      content: redacted,
      ...(isError ? { isError: true } : {}),
      ...(parsedResult.images.length ? { images: parsedResult.images } : {}),
    };
  } catch (error) {
    return {
      isError: true,
      content: redactText(
        error instanceof Error ? error.message : String(error),
        "secrets_and_paths",
      ),
    };
  }
}

export function parseMcpToolResult(result: unknown): {
  text: string;
  images: ProviderImagePart[];
} {
  if (!result || typeof result !== "object") {
    return { text: String(result), images: [] };
  }
  const record = result as {
    content?: unknown;
    structuredContent?: unknown;
    toolResult?: unknown;
    isError?: boolean;
  };
  if (Array.isArray(record.content)) {
    const parts: string[] = [];
    const images: ProviderImagePart[] = [];
    for (const part of record.content) {
      if (!part || typeof part !== "object") continue;
      const item = part as {
        type?: string;
        text?: string;
        mimeType?: string;
        data?: string;
        uri?: string;
      };
      if (item.type === "text" && typeof item.text === "string") {
        parts.push(item.text);
      } else if (item.type === "image") {
        const extracted = extractMcpImagePart(item);
        if (extracted) {
          if (images.length < MCP_TOOL_IMAGE_MAX_COUNT) {
            images.push(extracted);
            parts.push(`[image ${extracted.mimeType} attached for model vision]`);
          } else {
            parts.push(`[image ${item.mimeType ?? "unknown"} omitted: max ${MCP_TOOL_IMAGE_MAX_COUNT}]`);
          }
        } else {
          parts.push(`[image ${item.mimeType ?? "unknown"} omitted: invalid or oversized]`);
        }
      } else if (item.type === "audio") {
        parts.push(`[audio ${item.mimeType ?? "unknown"}]`);
      } else if (item.type === "resource" || item.type === "resource_link") {
        parts.push(`[resource ${item.uri ?? item.mimeType ?? "unknown"}]`);
      }
    }
    if (parts.length > 0 || images.length > 0) {
      return { text: parts.join("\n") || "[image observation]", images };
    }
  }
  if (record.structuredContent !== undefined) {
    return { text: JSON.stringify(record.structuredContent), images: [] };
  }
  if ("toolResult" in record) {
    return { text: JSON.stringify(record.toolResult), images: [] };
  }
  return { text: JSON.stringify(result), images: [] };
}

function extractMcpImagePart(item: {
  mimeType?: string;
  data?: string;
}): ProviderImagePart | null {
  const mime =
    item.mimeType === "image/png" || item.mimeType === "image/jpeg"
      ? item.mimeType
      : item.mimeType === "image/jpg"
        ? "image/jpeg"
        : null;
  if (!mime) return null;
  const raw = typeof item.data === "string" ? item.data.trim() : "";
  if (!raw) return null;
  // Allow data-URL prefix from some MCP servers.
  const base64 = raw.startsWith("data:")
    ? (raw.split(",", 2)[1] ?? "").trim()
    : raw;
  if (!base64 || base64.length > MCP_TOOL_IMAGE_MAX_BASE64_CHARS) return null;
  if (!/^[A-Za-z0-9+/=\s]+$/u.test(base64)) return null;
  return { mimeType: mime, base64: base64.replace(/\s+/gu, "") };
}
