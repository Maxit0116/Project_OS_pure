import { describe, expect, it } from "vitest";

import { createExecutorRegistry } from "../default-executors.js";
import {
  isRuntimeExecutorSelection,
  resolveRuntimePreference,
} from "../executor-selection.js";

describe("createExecutorRegistry runtime slot", () => {
  it("stays empty of CLI runtimes when no binaries are installed", () => {
    const registry = createExecutorRegistry({
      scripted: false,
      runtime: { which: () => undefined },
    });
    expect(registry.list().map((entry) => entry.id)).toEqual([]);
  });

  it("registers scripted independently of CLI availability", () => {
    const registry = createExecutorRegistry({
      scripted: true,
      runtime: { which: () => undefined },
    });
    expect(registry.list().map((entry) => entry.id)).toEqual(["scripted"]);
  });

  it("registers the preferred available CLI via auto-probe fallback", () => {
    const registry = createExecutorRegistry({
      scripted: false,
      runtimePreference: "auto",
      runtime: {
        which: (command) => (command === "codex" ? "/bin/codex" : undefined),
      },
    });
    expect(registry.list().map((entry) => entry.id)).toEqual(["codex"]);
    expect(registry.resolve("codex")?.label).toMatch(/Codex/i);
  });

  it("can register every available CLI when requested", () => {
    const registry = createExecutorRegistry({
      scripted: false,
      registerAllAvailableRuntimes: true,
      runtime: {
        which: () => undefined,
        forceRegister: true,
      },
    });
    expect(registry.list().map((entry) => entry.id).sort()).toEqual([
      "claude-code",
      "codex",
    ]);
  });
});

describe("resolveRuntimePreference", () => {
  it("honors an explicit id only when it is available", () => {
    expect(resolveRuntimePreference(["claude-code", "codex"], "auto", "codex")).toBe("codex");
    expect(resolveRuntimePreference(["claude-code"], "auto", "codex")).toBeUndefined();
    expect(resolveRuntimePreference(["claude-code", "codex"], "auto")).toBe("claude-code");
  });

  it("detects runtime selections against the available id set", () => {
    expect(isRuntimeExecutorSelection(
      { kind: "runtime", runtimeProfileId: "claude-code" },
      ["claude-code"],
    )).toBe(true);
    expect(isRuntimeExecutorSelection(
      { kind: "runtime", runtimeProfileId: "missing" },
      ["claude-code"],
    )).toBe(false);
    expect(isRuntimeExecutorSelection(
      { kind: "model", modelProfileId: "a" },
      ["claude-code"],
    )).toBe(false);
  });
});
