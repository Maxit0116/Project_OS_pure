import type {
  AssetCatalogEnvelope,
  AssetIndexEntry,
  AssetItemDetail,
  AssetProviderDescriptor,
  AssetSearchQuery,
} from "../../../contracts/asset-library.js";
import {
  ALL_ASSET_KINDS,
  ASSET_PROVIDER_MATRIX,
  BUNDLED_ASSET_ITEMS,
  BUNDLED_ASSET_PACKS,
  matchesAssetSearch,
  stripToIndexEntry,
} from "../bundled-catalog.js";
import type { AssetRegistryProvider, FetchedAssetPayload } from "../provider.js";

export const BUNDLED_PROVIDER_DESCRIPTOR: AssetProviderDescriptor = {
  id: "bundled",
  name: "Project OS Bundled Starter Catalog",
  category: "ui_system",
  kinds: ALL_ASSET_KINDS,
  licenseTier: "oss_permissive",
  mirrorAllowed: true,
  requiresApiKeyInDev: false,
  mode: "bundled",
  milestone: "M0",
  allowedHosts: [],
  enabled: true,
  status: "active",
  notes: "Offline-safe starter index and curated kits (~2 MB budget).",
};

export class BundledAssetProvider implements AssetRegistryProvider {
  readonly descriptor = BUNDLED_PROVIDER_DESCRIPTOR;
  readonly mode = "bundled" as const;

  private readonly byId = new Map<string, AssetItemDetail>(
    BUNDLED_ASSET_ITEMS.map((item) => [item.id, item]),
  );

  async listCatalog(): Promise<AssetCatalogEnvelope> {
    return {
      document: {
        schemaVersion: 1,
        catalogVersion: "bundled-2026.12.18",
        generatedAt: "2026-12-18T00:00:00.000Z",
        providers: [...ASSET_PROVIDER_MATRIX],
        packs: [...BUNDLED_ASSET_PACKS],
        items: BUNDLED_ASSET_ITEMS.map(stripToIndexEntry),
      },
      source: "bundled",
      verified: true,
      fetchedAt: new Date().toISOString(),
    };
  }

  async search(query: AssetSearchQuery): Promise<AssetIndexEntry[]> {
    return BUNDLED_ASSET_ITEMS.map(stripToIndexEntry).filter((entry) =>
      matchesAssetSearch(entry, query),
    );
  }

  async getItem(itemId: string): Promise<AssetItemDetail | null> {
    return this.byId.get(itemId) ?? null;
  }

  async fetchPayload(): Promise<FetchedAssetPayload | null> {
    // Bundled items ship inline snippets / recipes directly inside AssetItemDetail.
    return null;
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs?: number }> {
    return { ok: true, latencyMs: 0 };
  }
}
