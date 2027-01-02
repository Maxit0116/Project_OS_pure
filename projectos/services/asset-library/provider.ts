import type {
  AssetCatalogEnvelope,
  AssetIndexEntry,
  AssetItemDetail,
  AssetProviderDescriptor,
  AssetProviderMode,
  AssetRegistryRuntimeMode,
  AssetSearchQuery,
  AssetSearchResult,
} from "../../contracts/asset-library.js";

export interface FetchedAssetPayload {
  files: Array<{
    path: string;
    data: Buffer;
    sha256: string;
    contentType?: string;
  }>;
  fromCache: boolean;
}

/**
 * Unified provider interface.
 * UI, Composer, Marketplace, and Agent Harness never know whether an asset came
 * from bundled fallback, an upstream public API (dev), local workspace, or
 * Project OS's signed cloud CDN (prod).
 */
export interface AssetRegistryProvider {
  readonly descriptor: AssetProviderDescriptor;
  readonly mode: AssetProviderMode;
  listCatalog(opts?: { forceRefresh?: boolean }): Promise<AssetCatalogEnvelope>;
  search(query: AssetSearchQuery): Promise<AssetIndexEntry[]>;
  getItem(itemId: string): Promise<AssetItemDetail | null>;
  fetchPayload(item: AssetItemDetail): Promise<FetchedAssetPayload | null>;
  healthCheck(): Promise<{ ok: boolean; latencyMs?: number; reason?: string }>;
}

/**
 * Routes catalog/search/get calls across registered providers according to the
 * active runtime mode (`dev` | `prod` | `offline`) with graceful degradation.
 */
export class AssetProviderRouter {
  private readonly providers = new Map<string, AssetRegistryProvider>();

  constructor(private runtimeMode: AssetRegistryRuntimeMode = "dev") {}

  getMode(): AssetRegistryRuntimeMode {
    return this.runtimeMode;
  }

  setMode(mode: AssetRegistryRuntimeMode): void {
    this.runtimeMode = mode;
  }

  register(provider: AssetRegistryProvider): void {
    this.providers.set(provider.descriptor.id, provider);
  }

  get(providerId: string): AssetRegistryProvider | undefined {
    return this.providers.get(providerId);
  }

  listDescriptors(): AssetProviderDescriptor[] {
    return Array.from(this.providers.values()).map((p) => p.descriptor);
  }

  private isEligibleInMode(provider: AssetRegistryProvider): boolean {
    if (!provider.descriptor.enabled) return false;
    if (this.runtimeMode === "offline") {
      return (
        provider.mode === "bundled" || provider.mode === "local-workspace"
      );
    }
    if (this.runtimeMode === "prod") {
      // In prod, prefer cloud-cdn, bundled, and local-workspace; keep proxy_only providers too.
      return (
        provider.mode === "cloud-cdn" ||
        provider.mode === "bundled" ||
        provider.mode === "local-workspace" ||
        provider.descriptor.status === "proxy_only"
      );
    }
    // dev mode: allow bundled, local-workspace, upstream-api, git-registry (skip cloud-cdn unless explicitly registered)
    return provider.mode !== "cloud-cdn";
  }

  async search(query: AssetSearchQuery): Promise<AssetSearchResult> {
    const warnings: string[] = [];
    const sourcesQueried: string[] = [];
    const collected = new Map<string, AssetIndexEntry>();

    const candidates = Array.from(this.providers.values()).filter((p) => {
      if (!this.isEligibleInMode(p)) return false;
      if (
        !query.includeRemote &&
        p.mode !== "bundled" &&
        p.mode !== "local-workspace"
      ) {
        return false;
      }
      if (
        query.providerIds &&
        query.providerIds.length > 0 &&
        !query.providerIds.includes(p.descriptor.id)
      ) {
        return false;
      }
      const isMultiCategory =
        p.mode === "bundled" ||
        p.mode === "cloud-cdn" ||
        p.mode === "local-workspace";
      if (!isMultiCategory && query.category && p.descriptor.category !== query.category) {
        return false;
      }
      if (!isMultiCategory && query.kind && !p.descriptor.kinds.includes(query.kind)) {
        return false;
      }
      return true;
    });

    await Promise.all(
      candidates.map(async (provider) => {
        sourcesQueried.push(provider.descriptor.id);
        try {
          const hits = await provider.search(query);
          for (const item of hits) {
            if (!collected.has(item.id)) {
              collected.set(item.id, item);
            }
          }
        } catch (error) {
          warnings.push(
            `Provider "${provider.descriptor.id}" failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }),
    );

    const allItems = Array.from(collected.values());
    const sliced = allItems.slice(query.offset, query.offset + query.limit);
    return {
      items: sliced,
      total: allItems.length,
      mode: this.runtimeMode,
      sourcesQueried,
      warnings,
    };
  }

  async getItem(itemId: string): Promise<AssetItemDetail | null> {
    const prefix = itemId.includes(":") ? itemId.split(":")[0] : undefined;
    if (prefix) {
      const direct = this.providers.get(prefix);
      if (direct && this.isEligibleInMode(direct)) {
        const found = await direct.getItem(itemId).catch(() => null);
        if (found) return found;
      }
    }
    for (const provider of this.providers.values()) {
      if (!this.isEligibleInMode(provider)) continue;
      if (provider.descriptor.id === prefix) continue;
      const found = await provider.getItem(itemId).catch(() => null);
      if (found) return found;
    }
    return null;
  }
}
