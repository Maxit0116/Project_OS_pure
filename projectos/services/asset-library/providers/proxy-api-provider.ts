import type {
  AssetCatalogEnvelope,
  AssetIndexEntry,
  AssetItemDetail,
  AssetProviderDescriptor,
  AssetSearchQuery,
} from "../../../contracts/asset-library.js";
import type { McpDnsLookup } from "../../mcp/mcp-http-guard.js";
import type { AssetRegistryProvider, FetchedAssetPayload } from "../provider.js";
import { assertAssetUrlAllowed } from "../security.js";

export interface ProxyApiProviderOptions {
  descriptor: AssetProviderDescriptor;
  /** In dev: BYOK upstream search endpoint. In prod: Project OS proxy endpoint. */
  searchEndpoint: string;
  /** Optional API key getter (dev BYOK only; prod proxy injects key server-side). */
  getApiKey?: () => string | undefined;
  /** Header name when sending BYOK key (e.g. "Authorization"). */
  apiKeyHeader?: string;
  /** Optional prefix such as "Client-ID " or "Bearer ". */
  apiKeyPrefix?: string;
  /** Optional query-param name when provider expects key in query string (e.g. "api_key"). */
  apiKeyQueryParam?: string;
  /** Parse upstream/proxy JSON into lightweight AssetIndexEntry items. */
  mapResponse: (json: unknown, descriptor: AssetProviderDescriptor) => AssetIndexEntry[];
  fetchImpl?: typeof fetch | undefined;
  resolveDns?: McpDnsLookup | undefined;
}

/**
 * Proxy-only / BYOK provider for non-redistributable APIs (Unsplash, Pexels,
 * Pixabay, GIPHY, Tenor, Freesound, etc.).
 * - Never mirrors payloads into a CDN.
 * - Returns an empty result cleanly (no throw) when dev BYOK key is absent.
 */
export class ProxyApiAssetProvider implements AssetRegistryProvider {
  readonly mode = "upstream-api" as const;
  readonly descriptor: AssetProviderDescriptor;
  private readonly fetchImpl: typeof fetch;
  private readonly recentItems = new Map<string, AssetIndexEntry>();

  constructor(private readonly options: ProxyApiProviderOptions) {
    this.descriptor = { ...options.descriptor, mirrorAllowed: false };
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async listCatalog(): Promise<AssetCatalogEnvelope> {
    const now = new Date().toISOString();
    return {
      document: {
        schemaVersion: 1,
        catalogVersion: `${this.descriptor.id}-proxy`,
        generatedAt: now,
        providers: [this.descriptor],
        packs: [],
        items: [],
      },
      source: "upstream-api",
      verified: false,
      fetchedAt: now,
    };
  }

  async search(query: AssetSearchQuery): Promise<AssetIndexEntry[]> {
    const q = query.query.trim();
    if (!q) return [];
    const apiKey = this.options.getApiKey?.();
    if (
      this.descriptor.requiresApiKeyInDev &&
      this.descriptor.status !== "proxy_only" &&
      !apiKey
    ) {
      return [];
    }
    const url = new URL(this.options.searchEndpoint);
    url.searchParams.set("query", q);
    url.searchParams.set("q", q);
    url.searchParams.set("limit", String(Math.min(query.limit, 30)));
    if (apiKey && this.options.apiKeyQueryParam) {
      url.searchParams.set(this.options.apiKeyQueryParam, apiKey);
    }
    await assertAssetUrlAllowed(url.toString(), this.descriptor.allowedHosts, {
      resolveDns: this.options.resolveDns,
    });
    const headers: Record<string, string> = { Accept: "application/json" };
    if (apiKey && this.options.apiKeyHeader) {
      headers[this.options.apiKeyHeader] =
        `${this.options.apiKeyPrefix ?? ""}${apiKey}`;
    }
    const res = await this.fetchImpl(url.toString(), { headers });
    if (!res.ok) {
      throw new Error(`${this.descriptor.id} API HTTP ${res.status}`);
    }
    const json = (await res.json()) as unknown;
    const entries = this.options.mapResponse(json, this.descriptor);
    for (const entry of entries) {
      this.recentItems.set(entry.id, entry);
    }
    return entries;
  }

  async getItem(itemId: string): Promise<AssetItemDetail | null> {
    const entry = this.recentItems.get(itemId);
    if (!entry) return null;
    return {
      ...entry,
      peerDependencies: [],
      recipe: {
        type: "remote_url_ref",
        url: entry.provenance.upstreamUrl ?? entry.preview?.url ?? this.descriptor.homepage ?? "https://example.com",
      },
    };
  }

  async fetchPayload(): Promise<FetchedAssetPayload | null> {
    return null;
  }

  async healthCheck(): Promise<{ ok: boolean; reason?: string }> {
    if (
      this.descriptor.requiresApiKeyInDev &&
      this.descriptor.status !== "proxy_only" &&
      !this.options.getApiKey?.()
    ) {
      return { ok: false, reason: "API key not configured (BYOK)" };
    }
    return { ok: true };
  }
}
