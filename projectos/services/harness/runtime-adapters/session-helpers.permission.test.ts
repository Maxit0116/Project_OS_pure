import { describe, expect, it, vi } from "vitest";

import { resolveApproval } from "./session-helpers.js";
import type { ApprovalDecision } from "./types.js";

describe("resolveApproval permission timeout", () => {
  it("prefers onPermissionRequest and maps approved → allow", async () => {
    const decision = await resolveApproval(
      { requestId: "r1", toolName: "Bash" },
      {
        onPermissionRequest: async () => ({ approved: true }),
        onApprovalRequest: async (): Promise<ApprovalDecision> => "deny",
        timeoutMs: 1_000,
      },
    );
    expect(decision).toBe("allow");
  });

  it("maps rememberForSession → allow-session", async () => {
    const decision = await resolveApproval(
      { requestId: "r1", toolName: "Edit" },
      {
        onPermissionRequest: async () => ({
          approved: true,
          rememberForSession: true,
        }),
        timeoutMs: 1_000,
      },
    );
    expect(decision).toBe("allow-session");
  });

  it("safe-denies when the permission hook exceeds the timeout", async () => {
    const decision = await resolveApproval(
      { requestId: "r1", toolName: "Bash" },
      {
        onPermissionRequest: () =>
          new Promise((resolve) => {
            setTimeout(() => resolve({ approved: true }), 200);
          }),
        timeoutMs: 30,
      },
    );
    expect(decision).toBe("deny");
  });

  it("safe-denies when the legacy approval hook hangs", async () => {
    vi.useFakeTimers();
    try {
      const pending = resolveApproval(
        { requestId: "r1", toolName: "Bash" },
        {
          onApprovalRequest: () =>
            new Promise<"allow" | "deny" | "allow-session">(() => {}),
          timeoutMs: 50,
        },
      );
      await vi.advanceTimersByTimeAsync(60);
      await expect(pending).resolves.toBe("deny");
    } finally {
      vi.useRealTimers();
    }
  });

  it("defaults to allow when no hook is registered", async () => {
    await expect(
      resolveApproval({ requestId: "r1", toolName: "Bash" }, {}),
    ).resolves.toBe("allow");
  });
});
