import { describe, expect, it } from "vitest";

import {
  formatCitationBlock,
  formatCitationRef,
  shortContentRevision,
} from "./citation.js";

describe("retrieval citations", () => {
  it("shortens sha256 revisions for fence headers", () => {
    expect(
      shortContentRevision(
        "sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
      ),
    ).toBe("sha256:abcdef01");
    expect(formatCitationRef("src/a.ts", "sha256:abcdef0123456789")).toBe(
      "src/a.ts@sha256:abcdef01",
    );
  });

  it("renders a numbered citation block", () => {
    const block = formatCitationBlock({
      index: 2,
      corpus: "external_doc",
      path: "docs/glossary.md",
      label: "glossary",
      sourceRevision: "sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
      quote: "Invoice means a bill.",
    });
    expect(block).toContain("[2] docs/glossary.md@sha256:ffffffff (external_doc)");
    expect(block).toContain("Invoice means a bill.");
  });
});
