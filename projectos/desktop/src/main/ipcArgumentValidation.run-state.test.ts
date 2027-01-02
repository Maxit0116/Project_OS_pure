import { describe, expect, it } from "vitest";
import {
  assertProjectOsIpcArgs,
  PROJECTOS_IPC_METHODS,
} from "./ipcArgumentValidation.js";

describe("run-state IPC validation", () => {
  it("exposes decision and checkpoint methods with strict argument shapes", () => {
    expect(PROJECTOS_IPC_METHODS).toEqual(expect.arrayContaining([
      "getGlobalAgentContext",
      "inspectAgentNode",
      "listRunDecisions",
      "listRestoredPendingDecisions",
      "resolveRunDecision",
      "getDelegateLiveWaitSnapshot",
      "getRunCheckpoint",
      "probeAvailableRuntimes",
      "resolveCodingApproval",
    ]));
    expect(() => assertProjectOsIpcArgs("probeAvailableRuntimes", ["project"])).not.toThrow();
    expect(() => assertProjectOsIpcArgs("resolveCodingApproval", [
      "project",
      { runId: "run_1", approvalId: "appr_1", decision: "allow" },
    ])).not.toThrow();
    expect(() => assertProjectOsIpcArgs("getGlobalAgentContext", ["project", "en"])).not.toThrow();
    expect(() => assertProjectOsIpcArgs("inspectAgentNode", ["project", "node", "en"])).not.toThrow();
    expect(() => assertProjectOsIpcArgs("listRunDecisions", ["project", "run"])).not.toThrow();
    expect(() => assertProjectOsIpcArgs("listRestoredPendingDecisions", ["project", "run"])).not.toThrow();
    expect(() => assertProjectOsIpcArgs("getDelegateLiveWaitSnapshot", ["run_parent"])).not.toThrow();
    expect(() => assertProjectOsIpcArgs("getRunCheckpoint", ["project", "checkpoint"])).not.toThrow();
    expect(() => assertProjectOsIpcArgs("resolveRunDecision", [
      "project",
      "decision",
      1,
      { optionId: "continue" },
      undefined,
    ])).not.toThrow();
    expect(() => assertProjectOsIpcArgs("resolveRunDecision", [
      "project",
      "decision",
      "1",
      { optionId: "continue" },
      undefined,
    ])).toThrow(/Invalid arguments/);
    expect(() => assertProjectOsIpcArgs("listRestoredPendingDecisions", ["project"])).toThrow(
      /Invalid arguments/,
    );
    expect(() => assertProjectOsIpcArgs("getDelegateLiveWaitSnapshot", [])).toThrow(
      /Invalid arguments/,
    );
  });
});
