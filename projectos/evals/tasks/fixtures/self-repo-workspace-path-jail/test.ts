import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveInJail, normalizePosix } from "./src/index.ts";

describe("self-repo workspace path jail", () => {
  it("normalize collapses dot segments", () => {
    assert.equal(normalizePosix("/a/./b/../c"), "/a/c");
  });

  it("rejects traversal escapes", () => {
    const r = resolveInJail("/workspace", "src/../../etc/passwd", new Map());
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.match(r.error, /escape|jail/i);
  });

  it("resolves nested paths inside jail", () => {
    const r = resolveInJail("/workspace", "src/pkg/file.ts", new Map());
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.path, "/workspace/src/pkg/file.ts");
  });

  it("rejects symlink targets outside jail", () => {
    const links = new Map([["/workspace/src/link", "/etc/passwd"]]);
    const r = resolveInJail("/workspace", "src/link", links);
    assert.equal(r.ok, false);
  });

  it("follows relative symlink targets within jail", () => {
    const links = new Map([["/workspace/a/link", "../b/x"]]);
    const r = resolveInJail("/workspace", "a/link", links);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.path, "/workspace/b/x");
  });
});
