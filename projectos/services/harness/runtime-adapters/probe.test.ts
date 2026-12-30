import { describe, expect, it } from "vitest";

import {
  probeClaudeCode,
  probeCodex,
  probeRuntimeBinaries,
  whichOnPath,
} from "./probe.js";

describe("runtime availability probe", () => {
  it("reports missing binaries through the injected which", () => {
    const which = () => undefined;
    expect(probeClaudeCode(which)).toMatchObject({
      id: "claude-code",
      available: false,
      command: "claude",
    });
    expect(probeCodex(which)).toMatchObject({
      id: "codex",
      available: false,
      command: "codex",
    });
    expect(probeRuntimeBinaries(which)).toEqual({
      "claude-code": expect.objectContaining({ available: false }),
      codex: expect.objectContaining({ available: false }),
    });
  });

  it("returns the resolved path when which finds the binary", () => {
    expect(probeClaudeCode(() => "/opt/claude")).toEqual({
      id: "claude-code",
      available: true,
      command: "/opt/claude",
    });
  });

  it("rejects path traversal style command names for whichOnPath", () => {
    expect(whichOnPath("../claude")).toBeUndefined();
    expect(whichOnPath("claude;rm")).toBeUndefined();
  });
});
