import { describe, expect, it, vi } from "vitest";

import {
  executeMcpToolCall,
  MCP_TOOL_RESULT_MAX_CHARS,
  parseMcpToolResult,
} from "./mcp-execute.js";

describe("mcp execute", () => {
  it("calls the underlying client and redacts output", async () => {
    const callTool = vi.fn(async () => ({
      content: [{ type: "text", text: "ok /Users/secret/path token=sk-abcdefghijklmnopqrstuvwxyz012345" }],
    }));
    const result = await executeMcpToolCall({
      call: {
        id: "call_1",
        name: "mcp:docs:search",
        arguments: JSON.stringify({ query: "x" }),
      },
      getClient: async () => ({ callTool } as never),
    });
    expect(callTool).toHaveBeenCalledWith(
      { name: "search", arguments: { query: "x" } },
      undefined,
      undefined,
    );
    expect(result.isError).toBeUndefined();
    expect(result.content).toContain("[PATH]");
    expect(result.content).not.toContain("/Users/secret");
  });

  it("truncates oversized results and rejects bad names", async () => {
    const huge = "x".repeat(MCP_TOOL_RESULT_MAX_CHARS + 50);
    const result = await executeMcpToolCall({
      call: {
        id: "call_2",
        name: "mcp:docs:search",
        arguments: "{}",
      },
      getClient: async () => ({
        callTool: async () => ({ content: [{ type: "text", text: huge }] }),
      } as never),
    });
    expect(result.content).toContain("…[truncated]");

    const bad = await executeMcpToolCall({
      call: { id: "c", name: "not-mcp", arguments: "{}" },
      getClient: async () => {
        throw new Error("should not connect");
      },
    });
    expect(bad.isError).toBe(true);
  });

  it("extracts PNG/JPEG base64 images from MCP content for model vision", async () => {
    const pngB64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const result = await executeMcpToolCall({
      call: {
        id: "call_obs",
        name: "mcp:deskdive:desktop_observe",
        arguments: "{}",
      },
      getClient: async () =>
        ({
          callTool: async () => ({
            content: [
              { type: "text", text: '{"observation_id":1}' },
              { type: "image", mimeType: "image/png", data: pngB64 },
            ],
          }),
        }) as never,
    });
    expect(result.content).toContain("observation_id");
    expect(result.content).toContain("attached for model vision");
    expect(result.images).toEqual([{ mimeType: "image/png", base64: pngB64 }]);
  });

  it("parseMcpToolResult omits invalid or oversized images", () => {
    const parsed = parseMcpToolResult({
      content: [
        { type: "image", mimeType: "image/gif", data: "AAAA" },
        { type: "image", mimeType: "image/png", data: "" },
      ],
    });
    expect(parsed.images).toEqual([]);
    expect(parsed.text).toMatch(/omitted/);
  });
});
