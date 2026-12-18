import {
  AssetCatalogDocumentSchema,
  AssetItemDetailSchema,
  type AssetCatalogDocument,
  type AssetCatalogEnvelope,
  type AssetIndexEntry,
  type AssetItemDetail,
  type AssetProviderDescriptor,
  type AssetSearchQuery,
} from "../../../contracts/asset-library.js";
import type { McpDnsLookup } from "../../mcp/mcp-http-guard.js";
import { ALL_ASSET_KINDS, matchesAssetSearch } from "../bundled-catalog.js";
import type { AssetDiskCache } from "../cache.js";
import type { AssetRegistryProvider, FetchedAssetPayload } from "../provider.js";
import {
  assertAssetUrlAllowed,
  assertSha256Matches,
  verifyAssetCatalogSignature,
} from "../security.js";

export interface CloudCdnProviderOptions {
  /** Base CDN URL, e.g. https://assets.projectos.dev/v1 */
  baseUrl: string;
  /** Ed25519 SPKI public key (base64) for verifying catalog.json.sig. */
  publicKeySpkiBase64: string;
  cache: AssetDiskCache;
  fetchImpl?: typeof fetch | undefined;
  resolveDns?: McpDnsLookup | undefined;
  allowHttpForTest?: boolean | undefined;
}

/**
 * Production provider for Project OS's curated, adapted cloud CDN (R2/S3).
 * - Catalog manifest is fetched with ETag and verified via Ed25519.
 * - Individual item payloads are fetched lazily and verified via SHA-256.
 * - Never bulk-downloads the full repository.
 */
export class CloudCdnAssetProvider implements AssetRegistryProvider {
  readonly mode = "cloud-cdn" as const;
  readonly descriptor: AssetProviderDescriptor;

  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private catalogDoc: AssetCatalogDocument | null = null;

  constructor(private readonly options: CloudCdnProviderOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    const host = new URL(this.baseUrl).hostname;
    this.descriptor = {
      id: "projectos-cloud",
      name: "Project OS Curated Cloud Assets",
      category: "ui_system",
      kinds: ALL_ASSET_KINDS,
      licenseTier: "oss_permissive",
      mirrorAllowed: true,
      requiresApiKeyInDev: false,
      mode: "cloud-cdn",
      milestone: "M7",
      allowedHosts: [host],
      enabled: true,
      status: "active",
    };
  }

  async listCatalog(opts?: { forceRefresh?: boolean }): Promise<AssetCatalogEnvelope> {
    const catalogUrl = `${this.baseUrl}/catalog.json`;
    const sigUrl = `${this.baseUrl}/catalog.json.sig`;
    const cacheKey = `cloud:catalog:${catalogUrl}`;

    await assertAssetUrlAllowed(catalogUrl, this.descriptor.allowedHosts, {
      resolveDns: this.options.resolveDns,
      allowHttpForTest: this.options.allowHttpForTest,
    });

    const cached = await this.options.cache.get(cacheKey);
    const headers: Record<string, string> = {};
    if (cached?.etag && !opts?.forceRefresh) {
      headers["If-None-Match"] = cached.etag;
    }

    const res = await this.fetchImpl(catalogUrl, { headers });
    if (res.status === 304 && cached) {
      const doc = AssetCatalogDocumentSchema.parse(
        JSON.parse(cached.data.toString("utf8")),
      );
      this.catalogDoc = doc;
      return {
        document: doc,
        source: "cloud-cdn",
        verified: true,
        fetchedAt: new Date().toISOString(),
        etag: cached.etag,
      };
    }
    if (!res.ok) {
      throw new Error(`Cloud catalog HTTP ${res.status}`);
    }
    const bodyUtf8 = await res.text();
    const sigRes = await this.fetchImpl(sigUrl);
    if (!sigRes.ok) {
      throw new Error(`Cloud catalog signature HTTP ${sigRes.status}`);
    }
    const signatureBase64 = (await sigRes.text()).trim();

    verifyAssetCatalogSignature({
      bodyUtf8,
      signatureBase64,
      publicKeySpkiBase64: this.options.publicKeySpkiBase64,
    });

    const doc = AssetCatalogDocumentSchema.parse(JSON.parse(bodyUtf8));
    const etag = res.headers.get("etag") ?? undefined;
    await this.options.cache.put(cacheKey, Buffer.from(bodyUtf8, "utf8"), {
      etag,
    });
    this.catalogDoc = doc;
    return {
      document: doc,
      source: "cloud-cdn",
      verified: true,
      fetchedAt: new Date().toISOString(),
      ...(etag ? { etag } : {}),
    };
  }

  private async ensureCatalog(): Promise<AssetCatalogDocument> {
    if (this.catalogDoc) return this.catalogDoc;
    const env = await this.listCatalog();
    return env.document;
  }

  async search(query: AssetSearchQuery): Promise<AssetIndexEntry[]> {
    const doc = await this.ensureCatalog();
    return doc.items.filter((entry) => matchesAssetSearch(entry, query));
  }

  async getItem(itemId: string): Promise<AssetItemDetail | null> {
    const doc = await this.ensureCatalog();
    const entry = doc.items.find((i) => i.id === itemId);
    if (!entry) return null;

    const itemUrl = `${this.baseUrl}/items/${encodeURIComponent(itemId)}.json`;
    const cacheKey = `cloud:item:${itemId}:${entry.sha256 ?? entry.version}`;
    const cached = await this.options.cache.get(cacheKey);
    let bodyUtf8: string;
    if (cached) {
      bodyUtf8 = cached.data.toString("utf8");
    } else {
      await assertAssetUrlAllowed(itemUrl, this.descriptor.allowedHosts, {
        resolveDns: this.options.resolveDns,
        allowHttpForTest: this.options.allowHttpForTest,
      });
      const res = await this.fetchImpl(itemUrl);
      if (!res.ok) return null;
      bodyUtf8 = await res.text();
      if (entry.sha256) {
        assertSha256Matches(bodyUtf8, entry.sha256, itemId);
      }
      await this.options.cache.put(cacheKey, Buffer.from(bodyUtf8, "utf8"), {
        etag: res.headers.get("etag") ?? undefined,
      });
    }
    return AssetItemDetailSchema.parse(JSON.parse(bodyUtf8));
  }

  async fetchPayload(): Promise<FetchedAssetPayload | null> {
    return null;
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs?: number; reason?: string }> {
    const start = Date.now();
    try {
      const url = `${this.baseUrl}/catalog.json`;
      await assertAssetUrlAllowed(url, this.descriptor.allowedHosts, {
        resolveDns: this.options.resolveDns,
        allowHttpForTest: this.options.allowHttpForTest,
      });
      const res = await this.fetchImpl(url, { method: "HEAD" });
      return { ok: res.ok, latencyMs: Date.now() - start };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }
}
