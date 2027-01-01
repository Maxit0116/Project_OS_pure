/**
 * X5-C — runtime entrypoint applicability matcher unit tests.
 */
import { describe, expect, it } from "vitest";

import {
  isRuntimeEntrypointPath,
  matchGlobish,
  selectRuntimeEntrypointPaths,
  shouldVerifyRuntimeForChanges,
} from "../runtime-applicability.js";

describe("isRuntimeEntrypointPath", () => {
  it("matches server/app basenames and routes/sse/proxy paths", () => {
    expect(isRuntimeEntrypointPath("server.mjs")).toBe(true);
    expect(isRuntimeEntrypointPath("src/server.ts")).toBe(true);
    expect(isRuntimeEntrypointPath("app.js")).toBe(true);
    expect(isRuntimeEntrypointPath("routes/api.ts")).toBe(true);
    expect(isRuntimeEntrypointPath("src/sse-handler.ts")).toBe(true);
    expect(isRuntimeEntrypointPath("proxy.ts")).toBe(true);
    expect(isRuntimeEntrypointPath("lib/http-proxy.ts")).toBe(true);
  });

  it("skips pure library modules", () => {
    expect(isRuntimeEntrypointPath("src/math.ts")).toBe(false);
    expect(isRuntimeEntrypointPath("services/code-intel/symbol-graph.ts")).toBe(
      false,
    );
    expect(isRuntimeEntrypointPath("utils/format.ts")).toBe(false);
  });

  it("honours explicit patterns", () => {
    expect(
      isRuntimeEntrypointPath("packages/demo/gateway.ts", ["**/gateway.ts"]),
    ).toBe(true);
    expect(
      isRuntimeEntrypointPath("packages/demo/gateway.ts", ["server.*"]),
    ).toBe(false);
  });
});

describe("shouldVerifyRuntimeForChanges", () => {
  it("returns skipped for library-only changes", () => {
    const decision = shouldVerifyRuntimeForChanges([
      "src/math.ts",
      "src/lib/util.ts",
    ]);
    expect(decision.applicable).toBe(false);
    expect(decision.reason).toBe("no_runtime_entrypoint_match");
    expect(decision.matchedPaths).toEqual([]);
  });

  it("matches when any path is a runtime entrypoint", () => {
    const decision = shouldVerifyRuntimeForChanges([
      "src/math.ts",
      "server.mjs",
    ]);
    expect(decision.applicable).toBe(true);
    expect(decision.matchedPaths).toEqual(["server.mjs"]);
  });

  it("force overrides path matching", () => {
    const decision = shouldVerifyRuntimeForChanges(["src/math.ts"], {
      force: true,
    });
    expect(decision.applicable).toBe(true);
    expect(decision.reason).toBe("forced");
  });
});

describe("matchGlobish / selectRuntimeEntrypointPaths", () => {
  it("supports * and ** globs", () => {
    expect(matchGlobish("server.mjs", "server.*")).toBe(true);
    expect(matchGlobish("src/routes/a.ts", "**/routes/*")).toBe(true);
    expect(matchGlobish("src/math.ts", "server.*")).toBe(false);
  });

  it("dedupes matched paths", () => {
    expect(
      selectRuntimeEntrypointPaths([
        "server.mjs",
        "./server.mjs",
        "src/math.ts",
      ]),
    ).toEqual(["server.mjs"]);
  });
});
