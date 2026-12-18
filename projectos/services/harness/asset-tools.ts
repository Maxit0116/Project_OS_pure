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
      "Search repository-scoped and equipped external Project OS asset libraries (icons, fonts, components, forms, tokens, illustrations, photos, hooks, etc.). Results rank repo-local assets first. Returns compact metadata without heavy payloads.",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords in English or Chinese" },
        scope: {
          type: "string",
          enum: ["all", "repo", "personal", "external"],
          default: "all",
          description: "Filter to repo-local accumulated assets, personal global library, external libraries, or all (default: all).",
        },
        origin: {
          type: "string",
          enum: ["self_authored", "external_installed", "external_adapted"],
          description: "Filter repo-local assets by origin.",
        },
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
      "Fetch full details, adaptation brief, and install recipe (or live workspace_ref paths/importHint) for a single asset ID.",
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
      "Install a single verified external asset into the workspace (automatically recorded in the repo asset library). For a repo-local workspace_ref asset, returns its reuse paths/importHint without copying or overwriting files. Never auto-runs npm install.",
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
      "Record verified files from the current workspace into .projectos/assets/ as a reusable repo asset. Defaults to live workspace_ref (no duplicated source copy; supports text and binary files).",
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
        mode: {
          type: "string",
          enum: ["workspace_ref", "snapshot"],
          default: "workspace_ref",
        },
        importHint: { type: "string" },
        adaptationBrief: { type: "string" },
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
            providerId: item.providerId,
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
            ...(item.recipeSummary.primaryPath
              ? { path: item.recipeSummary.primaryPath }
              : {}),
            ...(item.recipeSummary.importHint
              ? { importHint: item.recipeSummary.importHint }
              : {}),
            ...(item.provenance.origin
              ? { origin: item.provenance.origin }
              : {}),
            ...(item.provenance.health
              ? { health: item.provenance.health }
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
