import { describe, expect, it, vi } from "vitest";

import {
  assessDeskDiveReadiness,
  DesktopComputerUseService,
} from "./desktop-computer-use-service.js";
import type { ModelGateway } from "./model-gateway/gateway.js";

describe("assessDeskDiveReadiness", () => {
  it("reports missing install and MCP with actionable steps", () => {
    const readiness = assessDeskDiveReadiness({
      mcpServers: [],
      platform: "darwin",
      deskDiveInstalled: false,
    });
    expect(readiness.ready).toBe(false);
    expect(readiness.deskDiveInstalled).toBe(false);
    expect(readiness.mcpConfigured).toBe(false);
    expect(readiness.screenRecordingGuidance).toMatch(/Screen Recording/i);
    expect(readiness.accessibilityGuidance).toMatch(/Accessibility/i);
    expect(readiness.steps.map((step) => step.id)).toEqual(
      expect.arrayContaining([
        "install_deskdive",
        "configure_mcp",
        "allow_screen_recording",
        "allow_accessibility",
      ]),
    );
    expect(readiness.installCommand).toMatch(/install\.sh/);
  });

  it("marks ready when DeskDive is installed and MCP is configured", () => {
    const readiness = assessDeskDiveReadiness({
      mcpServers: [
        {
          id: "deskdive",
          name: "DeskDive",
          enabled: true,
          transport: "stdio",
          command: "deskdive",
          args: ["mcp"],
        },
      ],
      platform: "darwin",
      deskDiveInstalled: true,
      needsPermissionGuidance: false,
    });
    expect(readiness.ready).toBe(true);
    expect(readiness.deskDiveInstalled).toBe(true);
    expect(readiness.mcpConfigured).toBe(true);
    expect(readiness.permissionsLikelyOk).toBe(true);
  });
});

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
      platform: "darwin",
      probeDeskDiveInstalled: () => false,
    });

    const result = await service.run({
      projectId: "proj_1",
      goal: "Click the blue button",
    });

    expect(result.status).toBe("failed");
    expect(result.error).toBe("deskdive_mcp_missing");
    expect(result.summary).toMatch(/DeskDive/i);
    expect(result.readiness?.ready).toBe(false);
    expect(result.readiness?.mcpConfigured).toBe(false);
    expect(result.readiness?.steps.some((step) => step.id === "install_deskdive")).toBe(
      true,
    );
    expect(gateway.completeWithTools).not.toHaveBeenCalled();
  });

  it("exposes getReadiness without starting a CU run", () => {
    const service = new DesktopComputerUseService({
      gateway: { completeWithTools: vi.fn() } as unknown as ModelGateway,
      getClient: async () => {
        throw new Error("unused");
      },
      resolveProfile: () => null,
      getMcpServers: () => [
        {
          id: "deskdive",
          name: "DeskDive",
          enabled: true,
          transport: "stdio",
          command: "deskdive",
          args: ["mcp"],
        },
      ],
      getWorkspaceRoot: () => "/tmp/ws",
      platform: "linux",
      probeDeskDiveInstalled: () => true,
    });

    const readiness = service.getReadiness("proj_1");
    expect(readiness.ready).toBe(true);
    expect(readiness.deskDiveInstalled).toBe(true);
    expect(readiness.mcpConfigured).toBe(true);
  });
});
