import type {
  AssetCatalogEnvelope,
  AssetIndexEntry,
  AssetItemDetail,
  AssetProviderDescriptor,
  AssetSearchQuery,
} from "../../../contracts/asset-library.js";
import type { McpDnsLookup } from "../../mcp/mcp-http-guard.js";
import type { AssetDiskCache } from "../cache.js";
import type { AssetRegistryProvider, FetchedAssetPayload } from "../provider.js";
import { assertAssetUrlAllowed, sha256Hex } from "../security.js";

const DEFAULT_SHADCN_HOSTS = ["ui.shadcn.com", "magicui.design", "originui.com"];
const DEFAULT_INDEX_URL = "https://ui.shadcn.com/r/index.json";
const DEFAULT_ITEM_BASE = "https://ui.shadcn.com/r/styles/new-york";

interface ShadcnIndexItem {
  name: string;
  type?: string;
  description?: string;
  dependencies?: string[];
  registryDependencies?: string[];
}

interface ShadcnRegistryFile {
  path?: string;
  target?: string;
  content?: string;
  type?: string;
}

interface ShadcnItemPayload extends ShadcnIndexItem {
  files?: ShadcnRegistryFile[];
}

export interface ShadcnRegistryProviderOptions {
  id?: string | undefined;
  name?: string | undefined;
  indexUrl?: string | undefined;
  itemBaseUrl?: string | undefined;
  allowedHosts?: string[] | undefined;
  cache?: AssetDiskCache | undefined;
  fetchImpl?: typeof fetch | undefined;
  resolveDns?: McpDnsLookup | undefined;
}

/**
 * Generic shadcn Registry JSON protocol provider.
 * Works with shadcn/ui, Magic UI, Origin UI, and any compatible registry.
 * Fetches only the lightweight index on search and a single item JSON on demand.
 */
export class ShadcnRegistryProvider implements AssetRegistryProvider {
  readonly mode = "upstream-api" as const;
  readonly descriptor: AssetProviderDescriptor;

  private readonly indexUrl: string;
  private readonly itemBaseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private indexCache: ShadcnIndexItem[] | null = null;

  constructor(private readonly options: ShadcnRegistryProviderOptions = {}) {
    const id = options.id ?? "shadcn-registry";
    const allowedHosts = options.allowedHosts ?? DEFAULT_SHADCN_HOSTS;
    this.indexUrl = options.indexUrl ?? DEFAULT_INDEX_URL;
    this.itemBaseUrl = (options.itemBaseUrl ?? DEFAULT_ITEM_BASE).replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.descriptor = {
      id,
      name: options.name ?? "shadcn/ui Registry (+ Magic UI / Origin UI)",
      category: "ui_system",
      kinds: ["ui_component", "marketing_block"],
      licenseTier: "oss_permissive",
      mirrorAllowed: true,
      requiresApiKeyInDev: false,
      mode: "upstream-api",
      milestone: "M2",
      homepage: "https://ui.shadcn.com/",
      allowedHosts,
      enabled: true,
      status: "active",
    };
  }

  private async loadIndex(forceRefresh = false): Promise<ShadcnIndexItem[]> {
    if (this.indexCache && !forceRefresh) return this.indexCache;
    const cacheKey = `${this.descriptor.id}:index:${this.indexUrl}`;
    if (!forceRefresh) {
      const cached = await this.options.cache?.get(cacheKey);
      if (cached) {
        this.indexCache = JSON.parse(cached.data.toString("utf8")) as ShadcnIndexItem[];
        return this.indexCache;
      }
    }
    await assertAssetUrlAllowed(this.indexUrl, this.descriptor.allowedHosts, {
      resolveDns: this.options.resolveDns,
    });
    const res = await this.fetchImpl(this.indexUrl);
    if (!res.ok) throw new Error(`Registry index HTTP ${res.status}`);
    const body = await res.text();
    const parsed = JSON.parse(body) as ShadcnIndexItem[] | { items?: ShadcnIndexItem[] };
    const items = Array.isArray(parsed) ? parsed : (parsed.items ?? []);
    this.indexCache = items;
    await this.options.cache?.put(cacheKey, Buffer.from(JSON.stringify(items), "utf8"), {
      etag: res.headers.get("etag") ?? undefined,
    });
    return items;
  }

  private toIndexEntry(raw: ShadcnIndexItem): AssetIndexEntry {
    const isBlock = (raw.type ?? "").includes("block");
    return {
      id: `${this.descriptor.id}:${raw.name}`,
      providerId: this.descriptor.id,
      category: "ui_system",
      kind: isBlock ? "marketing_block" : "ui_component",
      name: raw.name,
      summary: raw.description || `${raw.name} component from ${this.descriptor.name}.`,
      tags: [raw.name, ...raw.name.split("-"), "shadcn", isBlock ? "block" : "component"],
      styleTags: ["minimal", "clean"],
      targetStacks: ["react", "tailwind", "nextjs", "typescript"],
      license: { spdx: "MIT", tier: "oss_permissive" },
      version: "live",
      recipeSummary: {
        type: "shadcn_registry",
        primaryPackage: raw.dependencies?.[0],
      },
      provenance: {
        upstreamUrl: `${this.itemBaseUrl}/${encodeURIComponent(raw.name)}.json`,
        adaptedByProjectOs: false,
        trustTier: "curated",
      },
    };
  }

  async listCatalog(opts?: { forceRefresh?: boolean }): Promise<AssetCatalogEnvelope> {
    const items = await this.loadIndex(opts?.forceRefresh);
    const now = new Date().toISOString();
    return {
      document: {
        schemaVersion: 1,
        catalogVersion: `${this.descriptor.id}-${items.length}`,
        generatedAt: now,
        providers: [this.descriptor],
        packs: [],
        items: items.map((i) => this.toIndexEntry(i)),
      },
      source: "upstream-api",
      verified: false,
      fetchedAt: now,
    };
  }

  async search(query: AssetSearchQuery): Promise<AssetIndexEntry[]> {
    const q = query.query.trim().toLowerCase();
    const index = await this.loadIndex();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const hits: AssetIndexEntry[] = [];
    for (const raw of index) {
      const entry = this.toIndexEntry(raw);
      if (query.kind && entry.kind !== query.kind) continue;
      if (tokens.length > 0) {
        const hay = `${entry.name} ${entry.summary} ${entry.tags.join(" ")}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) continue;
      }
      hits.push(entry);
      if (hits.length >= query.limit) break;
    }
    return hits;
  }

  async getItem(itemId: string): Promise<AssetItemDetail | null> {
    const prefix = `${this.descriptor.id}:`;
    if (!itemId.startsWith(prefix)) return null;
    const itemName = itemId.slice(prefix.length).trim();
    if (!itemName || !/^[a-zA-Z0-9._-]+$/.test(itemName)) return null;

    const itemUrl = `${this.itemBaseUrl}/${encodeURIComponent(itemName)}.json`;
    const cacheKey = `${this.descriptor.id}:item:${itemName}`;
    let payload: ShadcnItemPayload;

    const cached = await this.options.cache?.get(cacheKey);
    if (cached) {
      payload = JSON.parse(cached.data.toString("utf8")) as ShadcnItemPayload;
    } else {
      await assertAssetUrlAllowed(itemUrl, this.descriptor.allowedHosts, {
        resolveDns: this.options.resolveDns,
      });
      const res = await this.fetchImpl(itemUrl);
      if (!res.ok) return null;
      const body = await res.text();
      payload = JSON.parse(body) as ShadcnItemPayload;
      await this.options.cache?.put(cacheKey, Buffer.from(body, "utf8"), {
        etag: res.headers.get("etag") ?? undefined,
      });
    }

    const base = this.toIndexEntry({ ...payload, name: payload.name || itemName });
    const inlineFiles = (payload.files ?? [])
      .filter((f): f is ShadcnRegistryFile & { content: string } => typeof f.content === "string")
      .map((f) => ({
        path: f.target || f.path || `src/components/ui/${itemName}.tsx`,
        sha256: sha256Hex(f.content),
        inlineContent: f.content,
        encoding: "utf8" as const,
      }));

    return {
      ...base,
      peerDependencies: payload.dependencies ?? [],
      adaptationBrief:
        "If the repository does not use Tailwind CSS, preserve component structure and Radix accessibility props while porting utility classes to existing CSS Modules + design tokens.",
      recipe:
        inlineFiles.length > 0
          ? {
              type: "file_copy",
              targetHint: "src/components/ui",
              files: inlineFiles,
            }
          : {
              type: "shadcn_registry",
              registryUrl: itemUrl,
              itemName,
            },
    };
  }

  async fetchPayload(): Promise<FetchedAssetPayload | null> {
    return null;
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs?: number; reason?: string }> {
    const start = Date.now();
    try {
      await assertAssetUrlAllowed(this.indexUrl, this.descriptor.allowedHosts, {
        resolveDns: this.options.resolveDns,
      });
      const res = await this.fetchImpl(this.indexUrl, { method: "HEAD" });
      return { ok: res.ok, latencyMs: Date.now() - start };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }
}
