import { promises as fs } from "node:fs";
import path from "node:path";
import {
  AssetItemDetailSchema,
  PERSONAL_ASSET_PACK_ID,
  PERSONAL_GLOBAL_PROVIDER_ID,
  type AssetCatalogEnvelope,
  type AssetIndexEntry,
  type AssetItemDetail,
  type AssetPackManifest,
  type AssetProviderDescriptor,
  type AssetSearchQuery,
  type InstallRecipe,
} from "../../../contracts/asset-library.js";
import {
  ALL_ASSET_KINDS,
  matchesAssetSearch,
  stripToIndexEntry,
} from "../bundled-catalog.js";
import { defaultPersonalAssetsDir } from "../cache.js";
import type { AssetRegistryProvider, FetchedAssetPayload } from "../provider.js";
import {
  resolveSafeWorkspacePath,
  sanitizeSvg,
  sha256Hex,
} from "../security.js";

const TEXT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".vue",
  ".svelte",
  ".css",
  ".scss",
  ".sass",
  ".less",
  ".styl",
  ".json",
  ".yaml",
  ".yml",
  ".md",
  ".mdx",
  ".html",
  ".svg",
  ".sql",
  ".graphql",
  ".gql",
  ".txt",
]);

/** Max raw file size so base64 (~4/3x) fits safely within AssetRecipeFileSchema.inlineContent (512 KB). */
const MAX_PROMOTE_BINARY_BYTES = 370_000;
const MAX_PROMOTE_TEXT_CHARS = 500_000;

function slugify(name: string): string {
  const clean = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5._-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return clean || `asset-${Date.now()}`;
}

interface StoredPersonalRecord {
  fileName: string;
  detail: AssetItemDetail;
}

export interface PromoteMaterializeOptions {
  name?: string | undefined;
  summary?: string | undefined;
  tags?: string[] | undefined;
  sourceRepoName?: string | undefined;
}

/**
 * User-level global personal asset library (~/.projectos/assets/).
 * Stores portable materialized snapshots (`file_copy` with utf8/base64 payloads)
 * so assets promoted from one repository can be installed into any other repository.
 */
export class PersonalAssetProvider implements AssetRegistryProvider {
  readonly mode = "personal-global" as const;
  readonly descriptor: AssetProviderDescriptor = {
    id: PERSONAL_GLOBAL_PROVIDER_ID,
    name: "Personal Global Assets",
    category: "code_logic",
    kinds: ALL_ASSET_KINDS,
    licenseTier: "private",
    mirrorAllowed: false,
    requiresApiKeyInDev: false,
    mode: "personal-global",
    milestone: "M5",
    allowedHosts: [],
    enabled: true,
    status: "active",
  };

  constructor(
    private readonly assetsDir = defaultPersonalAssetsDir(),
  ) {}

  private async loadRecords(): Promise<StoredPersonalRecord[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.assetsDir);
    } catch {
      return [];
    }
    const records: StoredPersonalRecord[] = [];
    for (const fileName of entries.sort()) {
      if (!fileName.endsWith(".asset.json")) continue;
      try {
        const raw = await fs.readFile(path.join(this.assetsDir, fileName), "utf8");
        const parsed = AssetItemDetailSchema.safeParse(JSON.parse(raw));
        if (parsed.success) {
          records.push({ fileName, detail: parsed.data });
        }
      } catch {
        // Skip unreadable/corrupt files
      }
    }
    return records;
  }

  async count(): Promise<number> {
    const records = await this.loadRecords();
    return records.length;
  }

  async toPackManifest(): Promise<AssetPackManifest> {
    const records = await this.loadRecords();
    return {
      id: PERSONAL_ASSET_PACK_ID,
      name: "Personal Library",
      nameZh: "个人全局素材库",
      description: `${records.length} portable snapshot(s) promoted across your repositories (~/.projectos/assets/).`,
      descriptionZh: `跨项目共享的 ${records.length} 个便携素材快照（~/.projectos/assets/），可一键安装到任意仓库。`,
      version: "1.0.0",
      recommendedRoles: ["frontend", "fullstack", "ui-designer", "devtool"],
      targetStacks: [],
      styleBrief:
        "Personal reusable snapshots promoted from prior repositories. Install into the current repo when matching the task.",
      providers: [PERSONAL_GLOBAL_PROVIDER_ID],
      pinnedItemIds: records.map((r) => r.detail.id).slice(0, 128),
      trustTier: "private",
    };
  }

  async listCatalog(): Promise<AssetCatalogEnvelope> {
    const records = await this.loadRecords();
    const now = new Date().toISOString();
    return {
      document: {
        schemaVersion: 1,
        catalogVersion: `personal-${records.length}`,
        generatedAt: now,
        providers: [],
        packs: [await this.toPackManifest()],
        items: records.map((r) => stripToIndexEntry(r.detail)),
      },
      source: "personal-global",
      verified: true,
      fetchedAt: now,
    };
  }

  async search(query: AssetSearchQuery): Promise<AssetIndexEntry[]> {
    const records = await this.loadRecords();
    return records
      .map((r) => stripToIndexEntry(r.detail))
      .filter((entry) => matchesAssetSearch(entry, query));
  }

  async getItem(itemId: string): Promise<AssetItemDetail | null> {
    const records = await this.loadRecords();
    return records.find((r) => r.detail.id === itemId)?.detail ?? null;
  }

  async fetchPayload(): Promise<FetchedAssetPayload | null> {
    return null;
  }

  /**
   * Materializes a workspace asset (`workspace_ref` or existing recipe) into a
   * self-contained portable snapshot under `~/.projectos/assets/`.
   */
  async materializeAndSave(
    sourceItem: AssetItemDetail,
    workspaceRoot: string,
    opts: PromoteMaterializeOptions = {},
  ): Promise<AssetItemDetail> {
    const name = opts.name?.trim() || sourceItem.name;
    const summary = opts.summary?.trim() || sourceItem.summary;
    const slug = slugify(name);
    const sourceRepoName =
      opts.sourceRepoName?.trim() ||
      sourceItem.provenance.sourceRepoName ||
      path.basename(workspaceRoot);

    const records = await this.loadRecords();
    const existing = records.find(
      (r) =>
        r.detail.provenance.upstreamId === sourceItem.id &&
        r.detail.provenance.sourceRepoName === sourceRepoName,
    );
    const id =
      existing?.detail.id ??
      `${PERSONAL_GLOBAL_PROVIDER_ID}:${sourceItem.kind}/${slug}`;
    const fileName = existing?.fileName ?? `${sourceItem.kind}--${slug}.asset.json`;

    let recipe: InstallRecipe = sourceItem.recipe;
    let recipeSummary = { ...sourceItem.recipeSummary };
    let totalBytes = 0;

    if (sourceItem.recipe.type === "workspace_ref") {
      const files: Array<{
        path: string;
        sha256: string;
        inlineContent: string;
        encoding: "utf8" | "base64";
      }> = [];

      for (const rel of sourceItem.recipe.paths) {
        const abs = resolveSafeWorkspacePath(workspaceRoot, rel);
        const buf = await fs.readFile(abs);
        totalBytes += buf.byteLength;
        const ext = path.posix.extname(rel).toLowerCase();
        const isText = TEXT_EXTENSIONS.has(ext);

        if (isText) {
          let text = buf.toString("utf8");
          if (ext === ".svg") text = sanitizeSvg(text);
          if (text.length > MAX_PROMOTE_TEXT_CHARS) {
            throw new Error(
              `File "${rel}" is too large to materialize into a portable snapshot (max ${MAX_PROMOTE_TEXT_CHARS} chars).`,
            );
          }
          files.push({
            path: rel,
            sha256: sha256Hex(text),
            inlineContent: text,
            encoding: "utf8",
          });
        } else {
          if (buf.byteLength > MAX_PROMOTE_BINARY_BYTES) {
            throw new Error(
              `Binary file "${rel}" is too large to materialize into a portable snapshot (max ${MAX_PROMOTE_BINARY_BYTES} bytes).`,
            );
          }
          files.push({
            path: rel,
            sha256: sha256Hex(buf),
            inlineContent: buf.toString("base64"),
            encoding: "base64",
          });
        }
      }

      const primaryPath = files[0]!.path;
      recipe = {
        type: "file_copy",
        targetHint: path.posix.dirname(primaryPath),
        files,
      };
      recipeSummary = {
        type: "file_copy",
        primaryPath,
      };
    }

    const tags = opts.tags
      ? opts.tags
      : Array.from(
          new Set(
            [...sourceItem.tags.filter((t) => t !== "repo"), "personal"].slice(
              0,
              24,
            ),
          ),
        );

    const { health: _health, ...restProvenance } = sourceItem.provenance;
    const detail: AssetItemDetail = AssetItemDetailSchema.parse({
      ...sourceItem,
      id,
      providerId: PERSONAL_GLOBAL_PROVIDER_ID,
      name,
      summary,
      tags,
      ...(totalBytes > 0 ? { sizeBytes: totalBytes } : {}),
      recipeSummary,
      provenance: {
        ...restProvenance,
        trustTier: "private",
        upstreamId: sourceItem.id,
        sourceRepoName,
      },
      recipe,
      updatedAt: new Date().toISOString(),
    });

    await fs.mkdir(this.assetsDir, { recursive: true });
    await fs.writeFile(
      path.join(this.assetsDir, fileName),
      `${JSON.stringify(detail, null, 2)}\n`,
      "utf8",
    );
    return detail;
  }

  async remove(itemId: string): Promise<boolean> {
    const records = await this.loadRecords();
    const found = records.find((r) => r.detail.id === itemId);
    if (!found) return false;
    await fs.rm(path.join(this.assetsDir, found.fileName), { force: true });
    return true;
  }

  async healthCheck(): Promise<{ ok: boolean }> {
    return { ok: true };
  }
}
