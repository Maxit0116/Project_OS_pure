import { describe, expect, it, vi } from "vitest";

import { CodingApprovalRegistry } from "./coding-approval-registry.js";

describe("CodingApprovalRegistry", () => {
  it("parks and resolves allow / deny / allow-session", async () => {
    const registry = new CodingApprovalRegistry({ timeoutMs: 5_000 });
    const pending = registry.waitForDecision("run_1", {
      requestId: "appr_1",
      toolName: "bash",
    });
    expect(registry.has("run_1", "appr_1")).toBe(true);
    expect(registry.resolve("run_1", "appr_1", "allow-session")).toBe(true);
    await expect(pending).resolves.toBe("allow-session");
    expect(registry.has("run_1", "appr_1")).toBe(false);
  });

  it("times out to deny and cleans up", async () => {
    vi.useFakeTimers();
    const registry = new CodingApprovalRegistry({ timeoutMs: 100 });
    const pending = registry.waitForDecision("run_1", {
      requestId: "appr_timeout",
      toolName: "write",
    });
    await vi.advanceTimersByTimeAsync(150);
    await expect(pending).resolves.toBe("deny");
    expect(registry.has("run_1", "appr_timeout")).toBe(false);
    vi.useRealTimers();
  });

  it("cancelRun rejects waiters", async () => {
    const registry = new CodingApprovalRegistry({ timeoutMs: 60_000 });
    const pending = registry.waitForDecision("run_x", {
      requestId: "appr_x",
      toolName: "bash",
    });
    registry.cancelRun("run_x", "cancelled by test");
    await expect(pending).rejects.toThrow(/cancelled/i);
  });
});
