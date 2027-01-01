import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getWireframePack, listWireframeGaps, listWireframePacks } from "./index.js";
import {
  SAMPLE_WIREFRAME_PACK_ID,
  seedSampleWireframePack,
} from "./seed-sample-pack.js";

describe("seedSampleWireframePack", () => {
  let root = "";

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("writes a draft sample with screens, flow, and a demo gap", () => {
    root = mkdtempSync(join(tmpdir(), "wfp-sample-"));
    const first = seedSampleWireframePack(root);
    expect(first.created).toBe(true);
    expect(first.pack.id).toBe(SAMPLE_WIREFRAME_PACK_ID);
    expect(first.pack.status).toBe("draft");
    expect(first.pack.screens).toHaveLength(4);
    expect(first.pack.flow.length).toBeGreaterThanOrEqual(3);
    expect(first.pack.screens[0]?.html?.includes("data-wireframe-l1")).toBe(true);
    expect(listWireframePacks(root).some((p) => p.id === SAMPLE_WIREFRAME_PACK_ID)).toBe(
      true,
    );
    expect(listWireframeGaps(root, SAMPLE_WIREFRAME_PACK_ID).length).toBeGreaterThan(0);

    const second = seedSampleWireframePack(root);
    expect(second.created).toBe(false);
    expect(second.skipped).toBe(true);
    expect(second.reason).toMatch(/already present/i);
    expect(getWireframePack(root, SAMPLE_WIREFRAME_PACK_ID)?.title).toContain("Team Board");
    expect(getWireframePack(root, SAMPLE_WIREFRAME_PACK_ID)?.title).toContain("[DEV]");
  });
});
