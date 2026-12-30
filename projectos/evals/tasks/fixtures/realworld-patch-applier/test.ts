import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyPatch, parseUnifiedDiff } from "./src/index.ts";

describe("patch applier", () => {
  it("applies a single hunk", () => {
    const original = "alpha\nbeta\ngamma\n";
    const patch = parseUnifiedDiff(`@@ -2,2 +2,2 @@
 beta
-gamma
+delta
`);
    const res = applyPatch(original, patch);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.text, "alpha\nbeta\ndelta\n");
    }
  });

  it("applies multiple hunks accounting for line drift", () => {
    const original = "one\ntwo\nthree\nfour\nfive\n";
    // First hunk inserts a line after "one" (+1 drift). Later hunks still
    // use old-file line numbers; the applier must accumulate drift.
    const patch = parseUnifiedDiff(`@@ -1,1 +1,2 @@
 one
+xtra
@@ -3,1 +4,1 @@
-three
+3
@@ -5,1 +6,1 @@
-five
+5
`);
    const res = applyPatch(original, patch);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.text, "one\nxtra\ntwo\n3\nfour\n5\n");
    }
  });

  it("fuzzy-matches context when shifted within fuzz", () => {
    const original = "a\nb\nc\nd\ne\n";
    const patch = parseUnifiedDiff(`@@ -2,3 +2,3 @@
 b
-c
+C
 e
`);
    // Insert a blank line so patch context is off by one; fuzz=2 should still find it.
    const skewed = "a\n\nb\nc\ne\n";
    const res = applyPatch(skewed, patch, { fuzz: 2 });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.text, "a\n\nb\nC\ne\n");
    }
  });

  it("fails when context is missing", () => {
    const original = "foo\nbar\n";
    const patch = parseUnifiedDiff(`@@ -1,2 +1,2 @@
 foo
-missing
+added
`);
    const res = applyPatch(original, patch);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.match(res.error, /context does not match/i);
    }
  });
});
