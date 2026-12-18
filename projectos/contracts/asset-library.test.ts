import { describe, expect, it } from "vitest";
import {
  AssetCatalogDocumentSchema,
  AssetKindSchema,
  AssetLicenseTierSchema,
  AssetPackManifestSchema,
  InstallRecipeSchema,
  canMirrorLicenseTier,
  requiresAttribution,
} from "./asset-library.js";

describe("asset-library contracts", () => {
  it("defines all 30 asset kinds across 4 categories", () => {
    expect(AssetKindSchema.options).toHaveLength(30);
    expect(AssetKindSchema.options).toContain("icon");
    expect(AssetKindSchema.options).toContain("gif");
    expect(AssetKindSchema.options).toContain("ui_component");
    expect(AssetKindSchema.options).toContain("form_schema");
    expect(AssetKindSchema.options).toContain("private_snippet");
  });

  it("enforces license mirror and attribution rules", () => {
    expect(canMirrorLicenseTier("oss_permissive")).toBe(true);
    expect(canMirrorLicenseTier("oss_attribution")).toBe(true);
    expect(canMirrorLicenseTier("free_api_no_redistribute")).toBe(false);
    expect(canMirrorLicenseTier("source_available_restricted")).toBe(false);
    expect(canMirrorLicenseTier("oss_copyleft_caution")).toBe(false);
    expect(canMirrorLicenseTier("private")).toBe(false);

    expect(requiresAttribution("oss_attribution")).toBe(true);
    expect(requiresAttribution("free_api_no_redistribute")).toBe(true);
    expect(requiresAttribution("oss_permissive")).toBe(false);
    expect(AssetLicenseTierSchema.options).toHaveLength(6);
  });

  it("validates discriminated install recipes", () => {
    expect(
      InstallRecipeSchema.parse({
        type: "npm_install",
        packages: ["lucide-react"],
      }).type,
    ).toBe("npm_install");
    expect(
      InstallRecipeSchema.parse({
        type: "shadcn_registry",
        registryUrl: "https://ui.shadcn.com/r/styles/new-york/button.json",
        itemName: "button",
      }).type,
    ).toBe("shadcn_registry");
    expect(() =>
      InstallRecipeSchema.parse({ type: "npm_install", packages: [] }),
    ).toThrow();
  });

  it("validates empty catalog envelope and pack manifest", () => {
    const doc = AssetCatalogDocumentSchema.parse({
      schemaVersion: 1,
      catalogVersion: "1.0.0",
      generatedAt: "2026-12-18T00:00:00.000Z",
    });
    expect(doc.items).toEqual([]);
    const pack = AssetPackManifestSchema.parse({
      id: "kit-test",
      name: "Test Kit",
      description: "A test kit",
    });
    expect(pack.trustTier).toBe("curated");
  });
});
