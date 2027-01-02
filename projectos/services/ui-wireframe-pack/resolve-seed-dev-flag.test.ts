import { afterEach, describe, expect, it } from "vitest";
import { resolveSeedDevWireframeSample } from "../project-os-local-api.js";

describe("resolveSeedDevWireframeSample", () => {
  const previous = process.env.PROJECTOS_SEED_WIREFRAME_SAMPLE;

  afterEach(() => {
    if (previous === undefined) delete process.env.PROJECTOS_SEED_WIREFRAME_SAMPLE;
    else process.env.PROJECTOS_SEED_WIREFRAME_SAMPLE = previous;
  });

  it("respects explicit true/false over env", () => {
    process.env.PROJECTOS_SEED_WIREFRAME_SAMPLE = "0";
    expect(resolveSeedDevWireframeSample(true)).toBe(true);
    process.env.PROJECTOS_SEED_WIREFRAME_SAMPLE = "1";
    expect(resolveSeedDevWireframeSample(false)).toBe(false);
  });

  it("reads env when explicit is omitted", () => {
    process.env.PROJECTOS_SEED_WIREFRAME_SAMPLE = "1";
    expect(resolveSeedDevWireframeSample()).toBe(true);
    process.env.PROJECTOS_SEED_WIREFRAME_SAMPLE = "0";
    expect(resolveSeedDevWireframeSample()).toBe(false);
    delete process.env.PROJECTOS_SEED_WIREFRAME_SAMPLE;
    expect(resolveSeedDevWireframeSample()).toBe(false);
  });
});
