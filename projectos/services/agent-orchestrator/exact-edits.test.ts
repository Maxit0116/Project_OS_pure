import { describe, expect, it } from "vitest";

import { ExactEditError, materializeExactEdits } from "./exact-edits.js";

describe("materializeExactEdits across distant regions", () => {
  it("applies later edits against original offsets so earlier replacements cannot shift them", () => {
    const before = [
      "line-0",
      "REGION_A_START",
      "alpha old",
      "REGION_A_END",
      ...Array.from({ length: 200 }, (_, index) => `pad-${index}`),
      "REGION_B_START",
      "beta old",
      "REGION_B_END",
      ...Array.from({ length: 200 }, (_, index) => `tail-${index}`),
      "REGION_C_START",
      "gamma old",
      "REGION_C_END",
    ].join("\n");

    const after = materializeExactEdits(
      before,
      [
        { search: "gamma old", replace: "gamma new — much longer replacement text" },
        { search: "alpha old", replace: "A" },
        { search: "beta old", replace: "beta new" },
      ],
      1_048_576,
    );

    expect(after).toContain("A\nREGION_A_END");
    expect(after).toContain("beta new\nREGION_B_END");
    expect(after).toContain("gamma new — much longer replacement text\nREGION_C_END");
    expect(after).not.toContain("alpha old");
    expect(after).not.toContain("beta old");
    expect(after).not.toContain("gamma old");
  });

  it("rejects overlapping, absent, ambiguous, and no-op edits", () => {
    expect(() => materializeExactEdits("abcdef", [
      { search: "abc", replace: "1" },
      { search: "cde", replace: "2" },
    ], 1_000)).toThrow(ExactEditError);

    expect(() => materializeExactEdits("abcdef", [
      { search: "zzz", replace: "1" },
    ], 1_000)).toThrow(expect.objectContaining({ category: "search_absent" }));

    expect(() => materializeExactEdits("repeat repeat", [
      { search: "repeat", replace: "once" },
    ], 1_000)).toThrow(expect.objectContaining({ category: "search_ambiguous" }));

    expect(() => materializeExactEdits("same", [
      { search: "same", replace: "same" },
    ], 1_000)).toThrow(expect.objectContaining({ category: "no_effect" }));
  });
});
