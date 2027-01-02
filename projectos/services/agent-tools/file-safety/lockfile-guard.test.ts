import { describe, expect, it } from "vitest";

import {
  LOCKFILE_GUARD_MARKER,
  LockfileGuard,
  LockfileGuardError,
  assertLockfileMutable,
  isGuardedLockfileOrGenerated,
} from "./lockfile-guard.js";

describe("LockfileGuard", () => {
  it("blocks common lockfiles with actionable package-manager advice", () => {
    const cases: Array<[string, string]> = [
      ["package-lock.json", "npm install"],
      ["apps/web/pnpm-lock.yaml", "pnpm install"],
      ["yarn.lock", "yarn install"],
      ["bun.lockb", "bun install"],
      ["Cargo.lock", "cargo generate-lockfile"],
      ["go.sum", "go mod tidy"],
      ["poetry.lock", "poetry lock"],
      ["Gemfile.lock", "bundle install"],
    ];
    for (const [path, command] of cases) {
      const result = assertLockfileMutable(path);
      expect(result.allowed).toBe(false);
      expect(result.kind).toBe("lockfile");
      expect(result.message).toContain(LOCKFILE_GUARD_MARKER);
      expect(result.message).toContain(command);
      expect(result.recommendedCommand).toBe(command);
    }
  });

  it("blocks generated *.pb.go / *.min.js / *.min.css", () => {
    expect(isGuardedLockfileOrGenerated("api/v1/foo.pb.go").kind).toBe(
      "generated",
    );
    expect(assertLockfileMutable("dist/app.min.js").allowed).toBe(false);
    expect(assertLockfileMutable("assets/site.min.css").message).toMatch(
      /minify|rebuild/i,
    );
    expect(assertLockfileMutable("api/msg.pb.go").message).toMatch(/protobuf|protoc|buf/i);
  });

  it("allows normal source files", () => {
    expect(assertLockfileMutable("src/index.ts").allowed).toBe(true);
    expect(assertLockfileMutable("package.json").allowed).toBe(true);
  });

  it("allows override via allowLockfileMutation", () => {
    const result = assertLockfileMutable("package-lock.json", {
      allowLockfileMutation: true,
    });
    expect(result.allowed).toBe(true);
  });

  it("LockfileGuard.assertAllowed throws LockfileGuardError", () => {
    const guard = new LockfileGuard();
    expect(() => guard.assertAllowed("yarn.lock")).toThrow(LockfileGuardError);
    expect(() =>
      guard.assertAllowed("yarn.lock", { allowLockfileMutation: true }),
    ).not.toThrow();
  });
});
