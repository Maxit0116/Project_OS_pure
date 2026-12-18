import { describe, expect, it } from "vitest";

import type { LoadedProjectOSWorkspace } from "../../persistence/workspace-store.js";
import { readCapabilityContext } from "../harness/tool-policy.js";
import {
  buildHarnessInstructions,
  extractEquippedAssetPacksFromTexts,
} from "../harness/instructions.js";
import { AssetLibraryService } from "../asset-library/index.js";
import { runAgentTool } from "./index.js";

describe("runAgentTool policy gate (T-2)", () => {
  const context = {
    workspace: { workspaceRoot: process.cwd() } as LoadedProjectOSWorkspace,
    getNodeContext: async () => {
      throw new Error("context should not be read");
    },
    getFileContext: async () => {
      throw new Error("context should not be read");
    },
  };
  const policy = readCapabilityContext({ allowedReadPaths: ["src/a.ts"] });

  it("denies grep_workspace and unknown tool names", async () => {
    await expect(
      runAgentTool("grep_workspace", { path: "src/a.ts" }, context, policy),
    ).rejects.toMatchObject({ code: "tool_policy_denied" });
    await expect(
      runAgentTool("brand_new_tool", {}, context, policy),
    ).rejects.toMatchObject({ code: "tool_policy_denied" });
  });

  it("allows asset_search in read-only mode and denies asset_capture without write capability", async () => {
    const assetLibrary = new AssetLibraryService({
      mode: "offline",
      includeSiteProviders: false,
    });
    const ctxWithAssets = { ...context, assetLibrary };
    const searchRes = await runAgentTool(
      "asset_search",
      { query: "登录", limit: 3 },
      ctxWithAssets,
      policy,
    );
    const parsed = JSON.parse(searchRes.output) as { items: Array<{ id: string }> };
    expect(parsed.items.some((i) => i.id === "bundled:form/login-zod")).toBe(true);

    await expect(
      runAgentTool(
        "asset_capture",
        {
          name: "X",
          summary: "X",
          category: "code_logic",
          kind: "private_snippet",
          relativePaths: ["src/a.ts"],
        },
        ctxWithAssets,
        policy,
      ),
    ).rejects.toMatchObject({ code: "tool_policy_denied" });
  });

  it("renders Asset Library reuse guidance in harness instructions when packs are equipped", () => {
    const withoutPacks = buildHarnessInstructions({
      baseSystemPrompt: "Base",
      mode: "change",
    });
    expect(withoutPacks).not.toContain("## Asset Library");

    const withPacks = buildHarnessInstructions({
      baseSystemPrompt: "Base",
      mode: "change",
      equippedAssetPacks: ["pack:repo-local", "kit-saas-clean"],
    });
    expect(withPacks).toContain("## Asset Library");
    expect(withPacks).toContain("workspace_ref");
  });

  it("extracts unique hub.assetPacks IDs from prompt and pin markdown", () => {
    const packs = extractEquippedAssetPacksFromTexts(
      "Build a pricing page\n\nhub.assetPacks=pack:repo-local, kit-saas-clean",
      "hub.assetPacks=kit-saas-clean, pack:personal-global\nhub.assets=shadcn:dialog",
    );
    expect(packs).toEqual([
      "pack:repo-local",
      "kit-saas-clean",
      "pack:personal-global",
    ]);
    expect(extractEquippedAssetPacksFromTexts("no packs here", undefined)).toEqual([]);
  });
});