import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { hashFileContent } from "../code-file-understanding-service.js";
import { symbolId } from "../code-intelligence/extract-exports.js";
import { graphSymbolId, hashGraphFileContent, sha256Hex } from "./hash.js";

describe("code graph portable hash", () => {
  it("matches Node sha256 and the existing content hash", () => {
    const samples = [
      "",
      "abc",
      "export function getTeamOverview() {}\n",
      "登录",
      "x".repeat(200),
    ];
    for (const sample of samples) {
      expect(sha256Hex(sample)).toBe(createHash("sha256").update(sample).digest("hex"));
      expect(hashGraphFileContent(sample)).toBe(hashFileContent(sample));
    }
  });

  it("matches the existing symbol id digest", () => {
    expect(graphSymbolId("lib/team.ts", "function", "getTeamOverview", 49)).toBe(
      symbolId("lib/team.ts", "function", "getTeamOverview", 49),
    );
  });
});
