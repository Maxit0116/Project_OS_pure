import type {
  AssetSearchQuery,
  CapturePrivateAssetRequest,
  InstallAssetRequest,
} from "../../contracts/asset-library.js";
import type { AssetLibraryService } from "../asset-library/index.js";

export type AssetHarnessToolName =
  | "asset_search"
  | "asset_get"
  | "asset_install"
  | "asset_capture";

export interface AssetHarnessToolSpec {
  name: AssetHarnessToolName;
  description: string;
  readOnly: boolean;
  inputSchema: Record<string, unknown>;
}

/**
 * Compact, token-budgeted tool definitions for Agent Harness / MCP exposure.
 * Search returns lightweight metadata only; never dumps full catalogs or SVGs.
 */
export const ASSET_HARNESS_TOOL_SPECS: readonly AssetHarnessToolSpec[] = [
  {
    name: "asset_search",
    description:
      "Search equipped Project OS asset libraries (icons, fonts, components, forms, tokens, illustrations, photos, hooks, etc.). Returns compact metadata without heavy payloads.",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords in English or Chinese" },
        category: {
          type: "string",
          enum: ["visual", "motion_media", "ui_system", "code_logic"],
        },
        kind: { type: "string" },
        packIds: { type: "array", items: { type: "string" } },
        stack: { type: "string" },
        limit: { type: "number", default: 8, maximum: 24 },
      },
    },
  },
  {
    name: "asset_get",
    description:
      "Fetch full details, adaptation brief, and install recipe for a single asset ID (lazy-loaded on demand).",
    readOnly: true,
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
      },
    },
  },
  {
    name: "asset_install",
    description:
      "Install a single verified asset into the current workspace (with SVG sanitization, SHA-256 check, lockfile, and attribution tracking). Never auto-runs npm install; returns pendingCommands for approval.",
    readOnly: false,
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        targetPath: { type: "string" },
        dryRun: { type: "boolean", default: false },
        overwrite: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "asset_capture",
    description:
      "Save verified files from the current workspace into .projectos/assets/ as a reusable private asset.",
    readOnly: false,
    inputSchema: {
      type: "object",
      required: ["name", "summary", "category", "kind", "relativePaths"],
      properties: {
        name: { type: "string" },
        summary: { type: "string" },
        category: {
          type: "string",
          enum: ["visual", "motion_media", "ui_system", "code_logic"],
        },
        kind: { type: "string" },
        relativePaths: { type: "array", items: { type: "string" } },
        tags: { type: "array", items: { type: "string" } },
      },
    },
  },
];

export async function executeAssetHarnessTool(
  service: AssetLibraryService,
  workspaceRoot: string,
  toolName: AssetHarnessToolName,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; data: unknown }> {
  switch (toolName) {
    case "asset_search": {
      const limit =
        typeof args.limit === "number" ? Math.min(Math.max(args.limit, 1), 24) : 8;
      const res = await service.search(
        { ...(args as Partial<AssetSearchQuery>), limit },
        workspaceRoot,
      );
      return {
        ok: true,
        data: {
          mode: res.mode,
          total: res.total,
          items: res.items.map((item) => ({
            id: item.id,
            name: item.nameZh || item.name,
            kind: item.kind,
            category: item.category,
            summary: (item.summaryZh || item.summary).slice(0, 140),
            license: item.license.spdx,
            licenseTier: item.license.tier,
            recipeType: item.recipeSummary.type,
            ...(item.recipeSummary.primaryPackage
              ? { package: item.recipeSummary.primaryPackage }
              : {}),
          })),
          ...(res.warnings.length > 0 ? { warnings: res.warnings } : {}),
        },
      };
    }
    case "asset_get": {
      const id = String(args.id ?? "").trim();
      if (!id) return { ok: false, data: { error: "Missing asset id" } };
      const detail = await service.getItem(id, workspaceRoot);
      if (!detail) return { ok: false, data: { error: `Asset not found: ${id}` } };
      return { ok: true, data: detail };
    }
    case "asset_install": {
      const id = String(args.id ?? "").trim();
      if (!id) return { ok: false, data: { error: "Missing asset id" } };
      const result = await service.install(
        workspaceRoot,
        args as Partial<InstallAssetRequest> & { id: string },
      );
      return { ok: result.ok, data: result };
    }
    case "asset_capture": {
      const created = await service.capturePrivateAsset(
        workspaceRoot,
        args as CapturePrivateAssetRequest,
      );
      return {
        ok: true,
        data: { id: created.id, name: created.name, kind: created.kind },
      };
    }
  }
}
