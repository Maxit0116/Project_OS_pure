import { describe, expect, it } from "vitest";

import { lookupSymbols } from "../code-intelligence/index.js";
import { graphLookupSymbols } from "./adapter.js";
import {
  getCodeGraphSessionStatus,
  startCodeGraphWorkspace,
  stopCodeGraphWorkspace,
} from "./lifecycle.js";

const live = process.env.PROJECTOS_CODEGRAPH_IN_TEST === "1";
const sampleRoot = process.env.PROJECTOS_CODEGRAPH_PROBE_ROOT;

describe.skipIf(!live || !sampleRoot)("code graph live sidecar", () => {
  it("indexes a real workspace and looks up a non-secret exported symbol", async () => {
    const root = sampleRoot!;
    try {
      startCodeGraphWorkspace({ workspaceRoot: root, enabled: true });
      let status = getCodeGraphSessionStatus(root);
      for (let i = 0; i < 40 && !status.available && status.indexState !== "failed"; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        status = getCodeGraphSessionStatus(root);
      }
      expect(status.failureReason).toBeNull();
      expect(status.available).toBe(true);
      expect(status.backend).toBe("codegraph");
      const graph = graphLookupSymbols({ workspaceRoot: root, name: "getTeamOverview" });
      const found = lookupSymbols({
        workspaceRoot: root,
        projectId: "probe",
        name: "getTeamOverview",
      });
      expect(graph?.symbols.some((symbol) => symbol.path === "lib/team.ts" && symbol.startLine === 49)).toBe(true);
      expect(found.symbols.some((symbol) => symbol.path === "lib/team.ts" && symbol.startLine === 49)).toBe(true);
    } finally {
      stopCodeGraphWorkspace(root);
    }
  });
});
