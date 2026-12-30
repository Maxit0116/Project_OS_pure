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
import { assertAssetUrlAllowed, sanitizeSvg, sha256Hex } from "../security.js";

const ICONIFY_ALLOWED_HOSTS = ["api.iconify.design"];
const DEFAULT_ICON_PREFIXES = "lucide,tabler,ph,heroicons,ri,simple-icons";

interface IconifySearchResponse {
  icons?: string[];
  total?: number;
}

export interface IconifyProviderOptions {
  cache?: AssetDiskCache | undefined;
  fetchImpl?: typeof fetch | undefined;
  resolveDns?: McpDnsLookup | undefined;
  prefixes?: string | undefined;
}

/**
 * Lazy-fetch provider for Iconify (covers Lucide, Tabler, Phosphor, Heroicons,
 * Remix Icon, Simple Icons, etc.). Only fetches the requested search page or
 * single sanitized SVG on demand.
 */
export class IconifyAssetProvider implements AssetRegistryProvider {
  readonly mode = "upstream-api" as const;
  readonly descriptor: AssetProviderDescriptor = {
    id: "iconify",
    name: "Iconify (Lucide / Tabler / Phosphor / Heroicons / Remix)",
    category: "visual",
    kinds: ["icon", "brand_icon"],
    licenseTier: "oss_permissive",
    mirrorAllowed: true,
    requiresApiKeyInDev: false,
    mode: "upstream-api",
    milestone: "M2",
    homepage: "https://iconify.design/",
    allowedHosts: ICONIFY_ALLOWED_HOSTS,
    enabled: true,
    status: "active",
  };

  private readonly fetchImpl: typeof fetch;
  private readonly prefixes: string;

  constructor(private readonly options: IconifyProviderOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.prefixes = options.prefixes ?? DEFAULT_ICON_PREFIXES;
  }

  async listCatalog(): Promise<AssetCatalogEnvelope> {
    const now = new Date().toISOString();
    return {
      document: {
        schemaVersion: 1,
        catalogVersion: "iconify-live",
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
    const limit = Math.min(Math.max(query.limit, 1), 64);
    const url = `https://api.iconify.design/search?query=${encodeURIComponent(q)}&limit=${limit}&prefixes=${encodeURIComponent(this.prefixes)}`;
    await assertAssetUrlAllowed(url, ICONIFY_ALLOWED_HOSTS, {
      resolveDns: this.options.resolveDns,
    });
    const res = await this.fetchImpl(url);
    if (!res.ok) {
      throw new Error(`Iconify search HTTP ${res.status}`);
    }
    const data = (await res.json()) as IconifySearchResponse;
    const icons = data.icons ?? [];
    return icons.map((full) => this.toIndexEntry(full));
  }

  private toIndexEntry(fullName: string): AssetIndexEntry {
    const [prefix = "lucide", name = fullName] = fullName.split(":");
    const isBrand = prefix === "simple-icons";
    return {
      id: `iconify:${prefix}/${name}`,
      providerId: "iconify",
      category: "visual",
      kind: isBrand ? "brand_icon" : "icon",
      name: `${prefix}:${name}`,
      summary: isBrand
        ? `Brand icon "${name}" from Simple Icons via Iconify.`
        : `Vector icon "${name}" from ${prefix} icon set via Iconify.`,
      tags: [prefix, name, ...name.split("-")],
      styleTags: ["minimal", "vector"],
      targetStacks: ["react", "vue", "vanilla"],
      license: {
        spdx: isBrand ? "CC0-1.0" : "MIT",
        tier: "oss_permissive",
        ...(isBrand
          ? { trademarkNotice: "Brand mark belongs to its respective trademark owner." }
          : {}),
      },
      preview: {
        type: "image",
        url: `https://api.iconify.design/${encodeURIComponent(prefix)}/${encodeURIComponent(name)}.svg`,
      },
      version: "live",
      recipeSummary: { type: "file_copy", primaryPackage: prefix === "lucide" ? "lucide-react" : undefined },
      provenance: {
        upstreamUrl: `https://icon-sets.iconify.design/${prefix}/${name}/`,
        adaptedByProjectOs: false,
        trustTier: "curated",
      },
    };
  }

  async getItem(itemId: string): Promise<AssetItemDetail | null> {
    if (!itemId.startsWith("iconify:")) return null;
    const rest = itemId.slice("iconify:".length);
    const [prefix, name] = rest.split("/");
    if (!prefix || !name) return null;

    const svgUrl = `https://api.iconify.design/${encodeURIComponent(prefix)}/${encodeURIComponent(name)}.svg`;
    const cacheKey = `iconify:svg:${prefix}/${name}`;
    let svgText: string;

    const cached = await this.options.cache?.get(cacheKey);
    if (cached) {
      svgText = cached.data.toString("utf8");
    } else {
      await assertAssetUrlAllowed(svgUrl, ICONIFY_ALLOWED_HOSTS, {
        resolveDns: this.options.resolveDns,
      });
      const res = await this.fetchImpl(svgUrl);
      if (!res.ok) return null;
      const rawSvg = await res.text();
      svgText = sanitizeSvg(rawSvg);
      await this.options.cache?.put(cacheKey, Buffer.from(svgText, "utf8"), {
        etag: res.headers.get("etag") ?? undefined,
      });
    }

    const base = this.toIndexEntry(`${prefix}:${name}`);
    const hash = sha256Hex(svgText);
    return {
      ...base,
      sha256: hash,
      preview: { type: "svg_inline", inline: svgText },
      peerDependencies: [],
      recipe: {
        type: "file_copy",
        targetHint: `src/assets/icons/${name}.svg`,
        files: [
          {
            path: `src/assets/icons/${name}.svg`,
            sha256: hash,
            inlineContent: svgText,
            encoding: "utf8",
          },
        ],
      },
    };
  }

  async fetchPayload(): Promise<FetchedAssetPayload | null> {
    return null;
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs?: number; reason?: string }> {
    const start = Date.now();
    try {
      const url = "https://api.iconify.design/collections?prefix=lucide";
      await assertAssetUrlAllowed(url, ICONIFY_ALLOWED_HOSTS, {
        resolveDns: this.options.resolveDns,
      });
      const res = await this.fetchImpl(url);
      return { ok: res.ok, latencyMs: Date.now() - start };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }
}
