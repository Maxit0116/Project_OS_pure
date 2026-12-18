import { promises as fs } from "node:fs";
import path from "node:path";
import {
  AssetItemDetailSchema,
  type AssetCatalogEnvelope,
  type AssetIndexEntry,
  type AssetItemDetail,
  type AssetProviderDescriptor,
  type AssetSearchQuery,
  type CapturePrivateAssetRequest,
} from "../../../contracts/asset-library.js";
import {
  ALL_ASSET_KINDS,
  matchesAssetSearch,
  stripToIndexEntry,
} from "../bundled-catalog.js";
import { projectPrivateAssetsDir } from "../cache.js";
import type { AssetRegistryProvider, FetchedAssetPayload } from "../provider.js";
import { resolveSafeWorkspacePath, sha256Hex } from "../security.js";

function slugify(name: string): string {
  const clean = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5._-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return clean || `asset-${Date.now()}`;
}

export class LocalWorkspaceAssetProvider implements AssetRegistryProvider {
  readonly mode = "local-workspace" as const;
  readonly descriptor: AssetProviderDescriptor = {
    id: "local-workspace",
    name: "Project & Personal Private Assets",
    category: "code_logic",
    kinds: ALL_ASSET_KINDS,
    licenseTier: "private",
    mirrorAllowed: false,
    requiresApiKeyInDev: false,
    mode: "local-workspace",
    milestone: "M5",
    allowedHosts: [],
    enabled: true,
    status: "active",
  };

  constructor(private readonly workspaceRoot: string) {}

  private get assetsDir(): string {
    return projectPrivateAssetsDir(this.workspaceRoot);
  }

  private async loadAll(): Promise<AssetItemDetail[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.assetsDir);
    } catch {
      return [];
    }
    const items: AssetItemDetail[] = [];
    for (const file of entries) {
      if (!file.endsWith(".asset.json")) continue;
      try {
        const raw = await fs.readFile(path.join(this.assetsDir, file), "utf8");
        const parsed = AssetItemDetailSchema.safeParse(JSON.parse(raw));
        if (parsed.success) items.push(parsed.data);
      } catch {
        // skip unreadable/corrupt private asset files
      }
    }
    return items;
  }

  async listCatalog(): Promise<AssetCatalogEnvelope> {
    const items = await this.loadAll();
    const now = new Date().toISOString();
    return {
      document: {
        schemaVersion: 1,
        catalogVersion: `local-${items.length}`,
        generatedAt: now,
        providers: [],
        packs: [],
        items: items.map(stripToIndexEntry),
      },
      source: "local-workspace",
      verified: true,
      fetchedAt: now,
    };
  }

  async search(query: AssetSearchQuery): Promise<AssetIndexEntry[]> {
    const items = await this.loadAll();
    return items
      .map(stripToIndexEntry)
      .filter((entry) => matchesAssetSearch(entry, query));
  }

  async getItem(itemId: string): Promise<AssetItemDetail | null> {
    const items = await this.loadAll();
    return items.find((i) => i.id === itemId) ?? null;
  }

  async fetchPayload(): Promise<FetchedAssetPayload | null> {
    return null;
  }

  async capture(req: CapturePrivateAssetRequest): Promise<AssetItemDetail> {
    const slug = slugify(req.name);
    const id = `local-workspace:${req.kind}/${slug}`;
    const files: Array<{
      path: string;
      sha256: string;
      inlineContent: string;
      encoding: "utf8";
    }> = [];

    for (const rel of req.relativePaths) {
      const abs = resolveSafeWorkspacePath(this.workspaceRoot, rel);
      const content = await fs.readFile(abs, "utf8");
      files.push({
        path: rel.replace(/\\/g, "/"),
        sha256: sha256Hex(content),
        inlineContent: content,
        encoding: "utf8",
      });
    }

    const detail: AssetItemDetail = AssetItemDetailSchema.parse({
      id,
      providerId: "local-workspace",
      category: req.category,
      kind: req.kind,
      name: req.name,
      ...(req.nameZh ? { nameZh: req.nameZh } : {}),
      summary: req.summary,
      tags: req.tags,
      styleTags: [],
      targetStacks: req.targetStacks,
      license: { spdx: "LicenseRef-Private", tier: "private" },
      version: "1.0.0",
      updatedAt: new Date().toISOString(),
      recipeSummary: { type: "file_copy" },
      provenance: { adaptedByProjectOs: false, trustTier: "private" },
      ...(req.adaptationBrief ? { adaptationBrief: req.adaptationBrief } : {}),
      peerDependencies: [],
      recipe: {
        type: "file_copy",
        targetHint: path.posix.dirname(files[0]!.path),
        files,
      },
    });

    await fs.mkdir(this.assetsDir, { recursive: true });
    const outFile = path.join(this.assetsDir, `${slug}.asset.json`);
    await fs.writeFile(outFile, `${JSON.stringify(detail, null, 2)}\n`, "utf8");
    return detail;
  }

  async healthCheck(): Promise<{ ok: boolean }> {
    return { ok: true };
  }
}
