import { describe, expect, it, vi } from "vitest";

import { createDefaultSettings } from "../../contracts/settings.js";
import {
  compileMirabaseContext,
  mergeRetrievalFences,
  mirabaseApiUrlFromMcpUrl,
  MIRABASE_MCP_LISTING_ID,
  packFromMirabaseResponse,
  resolveMirabaseEndpoint,
} from "./mirabase-context-adapter.js";

describe("mirabase context adapter", () => {
  it("strips /mcp from API URLs", () => {
    expect(mirabaseApiUrlFromMcpUrl("http://127.0.0.1:4010/mcp")).toBe(
      "http://127.0.0.1:4010",
    );
  });

  it("resolves from explicit settings when enabled", () => {
    const settings = createDefaultSettings("proj_mira");
    settings.mirabase = {
      enabled: true,
      apiUrl: "http://127.0.0.1:4010",
      authRef: "secret:mira",
      budgetTokens: 2000,
    };
    const resolved = resolveMirabaseEndpoint(settings);
    expect(resolved).toMatchObject({
      source: "settings",
      apiUrl: "http://127.0.0.1:4010",
      authRef: "secret:mira",
      budgetTokens: 2000,
    });
  });

  it("resolves from an enabled Marketplace MCP install", () => {
    const settings = createDefaultSettings("proj_mira");
    settings.mcpServers = [
      {
        id: "mirabase-local",
        name: "Mirabase Context",
        enabled: true,
        transport: "http",
        url: "http://127.0.0.1:4010/mcp",
        authRef: "mcp:mirabase-local",
        provenance: {
          listingId: MIRABASE_MCP_LISTING_ID,
          catalogVersion: "1",
          trustTier: "community",
          listingVersion: "0.11.4",
          installedAt: "2026-12-16T00:00:00.000Z",
          source: "catalog",
        },
      },
    ];
    expect(resolveMirabaseEndpoint(settings)).toMatchObject({
      source: "mcp",
      apiUrl: "http://127.0.0.1:4010",
      authRef: "mcp:mirabase-local",
    });
  });

  it("stays off when nothing is configured", () => {
    expect(resolveMirabaseEndpoint(createDefaultSettings("proj_mira"))).toBeNull();
  });

  it("packs citation fences from Mirabase items", () => {
    const pack = packFromMirabaseResponse({
      pack_id: "pack_1",
      items: [
        {
          path: "/demo/launch.md",
          version: "ver_b1d0",
          quote: "We ship the Quokka release on Monday.",
        },
      ],
    });
    expect(pack?.hitCount).toBe(1);
    expect(pack?.fence).toContain("[1] /demo/launch.md@ver_b1d0 (mirabase)");
    expect(pack?.fence).toContain("We ship the Quokka release on Monday.");
    expect(pack?.fence).toContain("not write authorization");
    expect(pack?.packId).toBe("pack_1");
  });

  it("merges fences without dropping the primary retrieval", () => {
    expect(mergeRetrievalFences("## Retrieval snapshot\nA", "## Mirabase\nB")).toBe(
      "## Retrieval snapshot\nA\n\n## Mirabase\nB",
    );
  });

  it("fails open on network errors", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    const pack = await compileMirabaseContext({
      query: "when do we ship?",
      apiUrl: "http://127.0.0.1:4010",
      fetchImpl,
      timeoutMs: 500,
    });
    expect(pack).toBeNull();
  });

  it("fails open on non-OK responses", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response("nope", { status: 503 }),
    ) as unknown as typeof fetch;
    const pack = await compileMirabaseContext({
      query: "when do we ship?",
      apiUrl: "http://127.0.0.1:4010",
      fetchImpl,
    });
    expect(pack).toBeNull();
  });

  it("compiles a pack from a successful response", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        items: [
          {
            path: "notes/plan.md",
            version: "sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
            text: "Ship on Monday.",
          },
        ],
      }),
    );
    const pack = await compileMirabaseContext({
      query: "when do we ship?",
      apiUrl: "http://127.0.0.1:4010",
      apiKey: "agent_key",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(pack?.hitCount).toBe(1);
    expect(pack?.fence).toContain("(mirabase)");
    expect(pack?.fence).toContain("Ship on Monday.");
    expect(fetchImpl).toHaveBeenCalledOnce();
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[1]?.headers).toMatchObject({
      authorization: "Bearer agent_key",
    });
  });
});
