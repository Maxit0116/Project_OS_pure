import { describe, expect, it, vi } from "vitest";

import { DesktopComputerUseService } from "./desktop-computer-use-service.js";
import type { ModelGateway } from "./model-gateway/gateway.js";

describe("DesktopComputerUseService", () => {
  it("returns a clear failure when DeskDive MCP is missing", async () => {
    const gateway = {
      completeWithTools: vi.fn(),
    } as unknown as ModelGateway;
    const service = new DesktopComputerUseService({
      gateway,
      getClient: async () => {
        throw new Error("should not connect");
      },
      resolveProfile: () =>
        ({
          id: "model_1",
          name: "Test",
          provider: "openai",
          model: "gpt-4o-mini",
          apiKeyRef: "ref",
        }) as never,
      getMcpServers: () => [],
      getWorkspaceRoot: () => "/tmp/ws",
      now: () => new Date("2026-03-16T00:00:00.000Z"),
    });

    const result = await service.run({
      projectId: "proj_1",
      goal: "Click the blue button",
    });

    expect(result.status).toBe("failed");
    expect(result.error).toBe("deskdive_mcp_missing");
    expect(result.summary).toMatch(/DeskDive/i);
    expect(gateway.completeWithTools).not.toHaveBeenCalled();
  });
});
