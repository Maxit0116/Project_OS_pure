import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyPatch, mergeHunks, parseUnifiedDiff } from "./src/index.ts";

describe("self-repo diff hunk merger", () => {
  it("applies multi-hunk patch with drift", () => {
    const original = "one\ntwo\nthree\nfour\nfive\n";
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
    const merged = mergeHunks(patch);
    assert.equal(merged.ok, true);
    const res = applyPatch(original, patch, { fuzz: 2 });
    assert.equal(res.ok, true);
    if (res.ok) assert.equal(res.text, "one\nxtra\ntwo\n3\nfour\n5\n");
  });

  it("detects overlapping hunks", () => {
    const patch = parseUnifiedDiff(`@@ -1,3 +1,3 @@
 a
-b
+B
@@ -2,2 +2,2 @@
-c
+C
`);
    const merged = mergeHunks(patch);
    assert.equal(merged.ok, false);
    if (merged.ok) return;
    assert.match(merged.error, /overlap/i);
  });

  it("rolls back on apply failure", () => {
    const original = "foo\nbar\n";
    const patch = parseUnifiedDiff(`@@ -1,2 +1,2 @@
 foo
-missing
+added
`);
    const res = applyPatch(original, patch);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.text, original);
  });
});
