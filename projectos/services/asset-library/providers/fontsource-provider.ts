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
import { assertAssetUrlAllowed } from "../security.js";

const FONTSOURCE_HOSTS = ["api.fontsource.org"];
const FONTSOURCE_LIST_URL = "https://api.fontsource.org/v1/fonts";

interface FontsourceEntry {
  id: string;
  family: string;
  category?: string;
  weights?: number[];
  subsets?: string[];
  variable?: boolean;
  license?: string;
}

export interface FontsourceProviderOptions {
  cache?: AssetDiskCache | undefined;
  fetchImpl?: typeof fetch | undefined;
  resolveDns?: McpDnsLookup | undefined;
}

export class FontsourceAssetProvider implements AssetRegistryProvider {
  readonly mode = "upstream-api" as const;
  readonly descriptor: AssetProviderDescriptor = {
    id: "fontsource",
    name: "Fontsource",
    category: "visual",
    kinds: ["font"],
    licenseTier: "oss_permissive",
    mirrorAllowed: true,
    requiresApiKeyInDev: false,
    mode: "upstream-api",
    milestone: "M2",
    homepage: "https://fontsource.org/",
    allowedHosts: FONTSOURCE_HOSTS,
    enabled: true,
    status: "active",
  };

  private readonly fetchImpl: typeof fetch;
  private listCache: FontsourceEntry[] | null = null;

  constructor(private readonly options: FontsourceProviderOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async loadList(forceRefresh = false): Promise<FontsourceEntry[]> {
    if (this.listCache && !forceRefresh) return this.listCache;
    const cacheKey = "fontsource:v1:fonts";
    if (!forceRefresh) {
      const cached = await this.options.cache?.get(cacheKey);
      if (cached) {
        this.listCache = JSON.parse(cached.data.toString("utf8")) as FontsourceEntry[];
        return this.listCache;
      }
    }
    await assertAssetUrlAllowed(FONTSOURCE_LIST_URL, FONTSOURCE_HOSTS, {
      resolveDns: this.options.resolveDns,
    });
    const res = await this.fetchImpl(FONTSOURCE_LIST_URL);
    if (!res.ok) throw new Error(`Fontsource HTTP ${res.status}`);
    const body = await res.text();
    const list = JSON.parse(body) as FontsourceEntry[];
    this.listCache = list;
    await this.options.cache?.put(cacheKey, Buffer.from(body, "utf8"), {
      etag: res.headers.get("etag") ?? undefined,
    });
    return list;
  }

  private toIndexEntry(raw: FontsourceEntry): AssetIndexEntry {
    const pkg = raw.variable
      ? `@fontsource-variable/${raw.id}`
      : `@fontsource/${raw.id}`;
    return {
      id: `fontsource:${raw.id}`,
      providerId: "fontsource",
      category: "visual",
      kind: "font",
      name: raw.family,
      summary: `${raw.category ?? "sans-serif"} font${raw.variable ? " (variable)" : ""} packaged by Fontsource.`,
      tags: [
        raw.id,
        raw.family.toLowerCase(),
        raw.category ?? "sans",
        ...(raw.subsets ?? []),
        "font",
        "字体",
      ],
      styleTags: [raw.category ?? "sans"],
      targetStacks: ["react", "nextjs", "vue", "vanilla"],
      license: { spdx: raw.license || "OFL-1.1", tier: "oss_permissive" },
      preview: { type: "font_specimen", inline: `${raw.family} · AaBbCc 0123456789` },
      version: "live",
      recipeSummary: { type: "font_import", primaryPackage: pkg },
      provenance: {
        upstreamUrl: `https://fontsource.org/fonts/${raw.id}`,
        adaptedByProjectOs: false,
        trustTier: "curated",
      },
    };
  }

  async listCatalog(opts?: { forceRefresh?: boolean }): Promise<AssetCatalogEnvelope> {
    const list = await this.loadList(opts?.forceRefresh);
    const now = new Date().toISOString();
    return {
      document: {
        schemaVersion: 1,
        catalogVersion: `fontsource-${list.length}`,
        generatedAt: now,
        providers: [this.descriptor],
        packs: [],
        items: list.slice(0, 200).map((f) => this.toIndexEntry(f)),
      },
      source: "upstream-api",
      verified: false,
      fetchedAt: now,
    };
  }

  async search(query: AssetSearchQuery): Promise<AssetIndexEntry[]> {
    const q = query.query.trim().toLowerCase();
    const list = await this.loadList();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const hits: AssetIndexEntry[] = [];
    for (const raw of list) {
      const entry = this.toIndexEntry(raw);
      if (tokens.length > 0) {
        const hay = `${entry.name} ${entry.tags.join(" ")}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) continue;
      }
      hits.push(entry);
      if (hits.length >= query.limit) break;
    }
    return hits;
  }

  async getItem(itemId: string): Promise<AssetItemDetail | null> {
    if (!itemId.startsWith("fontsource:")) return null;
    const fontId = itemId.slice("fontsource:".length);
    const list = await this.loadList();
    const raw = list.find((f) => f.id === fontId);
    if (!raw) return null;
    const base = this.toIndexEntry(raw);
    const pkg = raw.variable
      ? `@fontsource-variable/${raw.id}`
      : `@fontsource/${raw.id}`;
    return {
      ...base,
      peerDependencies: [],
      recipe: {
        type: "font_import",
        family: raw.family,
        weights: (raw.weights ?? [400]).map(String),
        fontsourcePkg: pkg,
        fallbackStack: `"${raw.family}", ${raw.category === "monospace" ? "ui-monospace, monospace" : raw.category === "serif" ? "Georgia, serif" : "system-ui, sans-serif"}`,
      },
    };
  }

  async fetchPayload(): Promise<FetchedAssetPayload | null> {
    return null;
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs?: number; reason?: string }> {
    const start = Date.now();
    try {
      await assertAssetUrlAllowed(FONTSOURCE_LIST_URL, FONTSOURCE_HOSTS, {
        resolveDns: this.options.resolveDns,
      });
      const res = await this.fetchImpl(FONTSOURCE_LIST_URL, { method: "HEAD" });
      return { ok: res.ok, latencyMs: Date.now() - start };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }
}
