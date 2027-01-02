import type {
  AssetIndexEntry,
  AssetProviderDescriptor,
} from "../../../contracts/asset-library.js";
import type { McpDnsLookup } from "../../mcp/mcp-http-guard.js";
import { ASSET_PROVIDER_MATRIX } from "../bundled-catalog.js";
import type { AssetDiskCache } from "../cache.js";
import type { AssetRegistryProvider } from "../provider.js";
import { ProxyApiAssetProvider } from "./proxy-api-provider.js";
import { ShadcnRegistryProvider } from "./shadcn-registry-provider.js";

function findDescriptor(id: string): AssetProviderDescriptor {
  const found = ASSET_PROVIDER_MATRIX.find((p) => p.id === id);
  if (!found) {
    throw new Error(`Missing provider descriptor in ASSET_PROVIDER_MATRIX: ${id}`);
  }
  return found;
}

function withProxyMode(
  desc: AssetProviderDescriptor,
  proxyBaseUrl?: string,
): { descriptor: AssetProviderDescriptor; endpoint: (upstream: string) => string } {
  if (!proxyBaseUrl) {
    return { descriptor: desc, endpoint: (u) => u };
  }
  const clean = proxyBaseUrl.replace(/\/+$/, "");
  const proxyHost = new URL(clean).hostname;
  return {
    descriptor: {
      ...desc,
      status: "proxy_only",
      requiresApiKeyInDev: false,
      allowedHosts: Array.from(new Set([...desc.allowedHosts, proxyHost])),
    },
    endpoint: () => `${clean}/proxy/${encodeURIComponent(desc.id)}`,
  };
}

export interface SiteProvidersOptions {
  cache?: AssetDiskCache | undefined;
  proxyBaseUrl?: string | undefined;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch | undefined;
  resolveDns?: McpDnsLookup | undefined;
}

/**
 * Builds concrete lazy-fetch providers for P0/P1/P2 sites:
 * - Magic UI & Origin UI (via generic shadcn Registry protocol)
 * - SVGL (brand icons)
 * - Openverse & Wikimedia Commons (CC0/CC-BY filtered photos)
 * - Unsplash, Pexels, Pixabay, Tenor, GIPHY, Freesound (BYOK in dev, proxy-only in prod)
 * - AmbientCG (CC0 PBR textures)
 * - JSON Schema Store (form/config schemas)
 */
export function createDefaultSiteProviders(
  options: SiteProvidersOptions = {},
): AssetRegistryProvider[] {
  const env = options.env ?? process.env;
  const providers: AssetRegistryProvider[] = [];

  // ── Community shadcn-compatible registries (M4) ──────────────────────────
  providers.push(
    new ShadcnRegistryProvider({
      id: "magic-ui",
      name: "Magic UI (shadcn Registry)",
      indexUrl: "https://magicui.design/r/index.json",
      itemBaseUrl: "https://magicui.design/r/styles/default",
      allowedHosts: ["magicui.design"],
      cache: options.cache,
      fetchImpl: options.fetchImpl,
      resolveDns: options.resolveDns,
    }),
    new ShadcnRegistryProvider({
      id: "origin-ui",
      name: "Origin UI (shadcn Registry)",
      indexUrl: "https://originui.com/r/index.json",
      itemBaseUrl: "https://originui.com/r",
      allowedHosts: ["originui.com"],
      cache: options.cache,
      fetchImpl: options.fetchImpl,
      resolveDns: options.resolveDns,
    }),
  );

  // ── SVGL brand icons (M2) ────────────────────────────────────────────────
  {
    const base = withProxyMode(findDescriptor("svgl"), options.proxyBaseUrl);
    providers.push(
      new ProxyApiAssetProvider({
        descriptor: base.descriptor,
        searchEndpoint: base.endpoint("https://api.svgl.app"),
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
        mapResponse: (json): AssetIndexEntry[] => {
          const arr = Array.isArray(json) ? json : [];
          return arr.slice(0, 30).map((raw) => {
            const item = raw as {
              id?: number | string;
              title?: string;
              category?: string;
              route?: string | { light?: string; dark?: string };
              url?: string;
            };
            const title = item.title ?? String(item.id ?? "brand");
            const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
            const svgUrl =
              typeof item.route === "string"
                ? item.route
                : (item.route?.dark ?? item.route?.light);
            return {
              id: `svgl:${slug}`,
              providerId: "svgl",
              category: "visual",
              kind: "brand_icon",
              name: title,
              summary: `${title} brand SVG${item.category ? ` (${item.category})` : ""} via SVGL.`,
              tags: [slug, title.toLowerCase(), ...(item.category ? [item.category.toLowerCase()] : []), "logo", "brand"],
              styleTags: ["vector"],
              targetStacks: ["react", "vue", "vanilla"],
              license: {
                spdx: "MIT",
                tier: "oss_permissive",
                trademarkNotice: "Brand mark belongs to its respective trademark owner.",
              },
              ...(svgUrl ? { preview: { type: "image", url: svgUrl } } : {}),
              version: "live",
              recipeSummary: { type: "remote_url_ref" },
              provenance: {
                ...(item.url ? { upstreamUrl: item.url } : {}),
                adaptedByProjectOs: false,
                trustTier: "curated",
              },
            };
          });
        },
      }),
    );
  }

  // ── Openverse CC0/CC-BY photos (M4) ──────────────────────────────────────
  {
    const base = withProxyMode(findDescriptor("openverse"), options.proxyBaseUrl);
    providers.push(
      new ProxyApiAssetProvider({
        descriptor: base.descriptor,
        searchEndpoint: base.endpoint(
          "https://api.openverse.org/v1/images/?license=cc0,by,pdm&license_type=commercial",
        ),
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
        mapResponse: (json): AssetIndexEntry[] => {
          const results = ((json as { results?: unknown[] })?.results ?? []);
          return results.slice(0, 24).map((raw) => {
            const r = raw as {
              id: string;
              title?: string;
              creator?: string;
              license?: string;
              thumbnail?: string;
              url?: string;
              foreign_landing_url?: string;
              attribution?: string;
            };
            const isCc0 = r.license === "cc0" || r.license === "pdm";
            return {
              id: `openverse:${r.id}`,
              providerId: "openverse",
              category: "visual",
              kind: "photo",
              name: r.title || `Openverse ${r.id.slice(0, 8)}`,
              summary: r.creator ? `Photo by ${r.creator} via Openverse.` : "Open-licensed photo via Openverse.",
              tags: ["photo", "openverse", r.license ?? "cc"],
              styleTags: ["photography"],
              targetStacks: ["vanilla", "react", "nextjs"],
              license: {
                spdx: isCc0 ? "CC0-1.0" : "CC-BY-4.0",
                tier: isCc0 ? "oss_permissive" : "oss_attribution",
                ...(r.attribution ? { attributionText: r.attribution } : {}),
              },
              ...(r.thumbnail || r.url
                ? { preview: { type: "image", url: r.thumbnail ?? r.url } }
                : {}),
              version: "live",
              recipeSummary: { type: "remote_url_ref" },
              provenance: {
                ...(r.foreign_landing_url ? { upstreamUrl: r.foreign_landing_url } : {}),
                adaptedByProjectOs: false,
                trustTier: "community",
              },
            };
          });
        },
      }),
    );
  }

  // ── Wikimedia Commons (M4) ───────────────────────────────────────────────
  {
    const base = withProxyMode(findDescriptor("wikimedia"), options.proxyBaseUrl);
    providers.push(
      new ProxyApiAssetProvider({
        descriptor: base.descriptor,
        searchEndpoint: base.endpoint(
          "https://commons.wikimedia.org/w/api.php?action=query&format=json&list=search&srnamespace=6&origin=*",
        ),
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
        mapResponse: (json): AssetIndexEntry[] => {
          const list = ((json as { query?: { search?: unknown[] } })?.query?.search ?? []);
          return list.slice(0, 20).map((raw) => {
            const r = raw as { pageid: number; title: string };
            return {
              id: `wikimedia:${r.pageid}`,
              providerId: "wikimedia",
              category: "visual",
              kind: "photo",
              name: r.title.replace(/^File:/, ""),
              summary: "Media entry from Wikimedia Commons (verify specific license before shipping).",
              tags: ["wikimedia", "commons", "photo"],
              styleTags: ["photography"],
              targetStacks: ["vanilla", "react"],
              license: { spdx: "CC-BY-4.0", tier: "oss_attribution" },
              version: "live",
              recipeSummary: { type: "remote_url_ref" },
              provenance: {
                upstreamUrl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(r.title)}`,
                adaptedByProjectOs: false,
                trustTier: "community",
              },
            };
          });
        },
      }),
    );
  }

  // ── Unsplash (BYOK / Proxy-Only, M4) ─────────────────────────────────────
  {
    const base = withProxyMode(findDescriptor("unsplash"), options.proxyBaseUrl);
    providers.push(
      new ProxyApiAssetProvider({
        descriptor: base.descriptor,
        searchEndpoint: base.endpoint("https://api.unsplash.com/search/photos"),
        getApiKey: () => env.UNSPLASH_ACCESS_KEY,
        apiKeyHeader: "Authorization",
        apiKeyPrefix: "Client-ID ",
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
        mapResponse: (json): AssetIndexEntry[] => {
          const results = ((json as { results?: unknown[] })?.results ?? []);
          return results.slice(0, 24).map((raw) => {
            const r = raw as {
              id: string;
              alt_description?: string;
              description?: string;
              urls?: { small?: string; regular?: string };
              links?: { html?: string };
              user?: { name?: string };
            };
            const author = r.user?.name ?? "Unsplash contributor";
            return {
              id: `unsplash:${r.id}`,
              providerId: "unsplash",
              category: "visual",
              kind: "photo",
              name: r.alt_description || r.description || `Unsplash ${r.id}`,
              summary: `Photo by ${author} on Unsplash.`,
              tags: ["photo", "unsplash"],
              styleTags: ["photography"],
              targetStacks: ["vanilla", "react", "nextjs"],
              license: {
                spdx: "LicenseRef-Unsplash",
                tier: "free_api_no_redistribute",
                attributionText: `Photo by ${author} on Unsplash`,
              },
              ...(r.urls?.small ? { preview: { type: "image", url: r.urls.small } } : {}),
              version: "live",
              recipeSummary: { type: "remote_url_ref" },
              provenance: {
                ...(r.links?.html ? { upstreamUrl: r.links.html } : {}),
                adaptedByProjectOs: false,
                trustTier: "curated",
              },
            };
          });
        },
      }),
    );
  }

  // ── Pexels Photos (BYOK / Proxy-Only, M4) ────────────────────────────────
  {
    const base = withProxyMode(findDescriptor("pexels"), options.proxyBaseUrl);
    providers.push(
      new ProxyApiAssetProvider({
        descriptor: base.descriptor,
        searchEndpoint: base.endpoint("https://api.pexels.com/v1/search"),
        getApiKey: () => env.PEXELS_API_KEY,
        apiKeyHeader: "Authorization",
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
        mapResponse: (json): AssetIndexEntry[] => {
          const photos = ((json as { photos?: unknown[] })?.photos ?? []);
          return photos.slice(0, 24).map((raw) => {
            const r = raw as {
              id: number;
              alt?: string;
              photographer?: string;
              url?: string;
              src?: { medium?: string; large?: string };
            };
            const author = r.photographer ?? "Pexels contributor";
            return {
              id: `pexels:${r.id}`,
              providerId: "pexels",
              category: "visual",
              kind: "photo",
              name: r.alt || `Pexels ${r.id}`,
              summary: `Photo by ${author} on Pexels.`,
              tags: ["photo", "pexels"],
              styleTags: ["photography"],
              targetStacks: ["vanilla", "react", "nextjs"],
              license: {
                spdx: "LicenseRef-Pexels",
                tier: "free_api_no_redistribute",
                attributionText: `Photo by ${author} on Pexels`,
              },
              ...(r.src?.medium ? { preview: { type: "image", url: r.src.medium } } : {}),
              version: "live",
              recipeSummary: { type: "remote_url_ref" },
              provenance: {
                ...(r.url ? { upstreamUrl: r.url } : {}),
                adaptedByProjectOs: false,
                trustTier: "curated",
              },
            };
          });
        },
      }),
    );
  }

  // ── Pixabay (BYOK / Proxy-Only, M4) ──────────────────────────────────────
  {
    const base = withProxyMode(findDescriptor("pixabay"), options.proxyBaseUrl);
    providers.push(
      new ProxyApiAssetProvider({
        descriptor: base.descriptor,
        searchEndpoint: base.endpoint("https://pixabay.com/api/"),
        getApiKey: () => env.PIXABAY_API_KEY,
        apiKeyQueryParam: "key",
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
        mapResponse: (json): AssetIndexEntry[] => {
          const hits = ((json as { hits?: unknown[] })?.hits ?? []);
          return hits.slice(0, 24).map((raw) => {
            const r = raw as {
              id: number;
              tags?: string;
              user?: string;
              previewURL?: string;
              pageURL?: string;
            };
            return {
              id: `pixabay:${r.id}`,
              providerId: "pixabay",
              category: "visual",
              kind: "photo",
              name: r.tags || `Pixabay ${r.id}`,
              summary: `Image by ${r.user ?? "Pixabay"} on Pixabay.`,
              tags: (r.tags ?? "photo").split(",").map((s) => s.trim()).filter(Boolean),
              styleTags: ["photography"],
              targetStacks: ["vanilla", "react"],
              license: {
                spdx: "LicenseRef-Pixabay",
                tier: "free_api_no_redistribute",
                attributionText: `Image via Pixabay (${r.user ?? "contributor"})`,
              },
              ...(r.previewURL ? { preview: { type: "image", url: r.previewURL } } : {}),
              version: "live",
              recipeSummary: { type: "remote_url_ref" },
              provenance: {
                ...(r.pageURL ? { upstreamUrl: r.pageURL } : {}),
                adaptedByProjectOs: false,
                trustTier: "curated",
              },
            };
          });
        },
      }),
    );
  }

  // ── Tenor GIFs (BYOK / Proxy-Only, M6) ───────────────────────────────────
  {
    const base = withProxyMode(findDescriptor("tenor"), options.proxyBaseUrl);
    providers.push(
      new ProxyApiAssetProvider({
        descriptor: base.descriptor,
        searchEndpoint: base.endpoint("https://tenor.googleapis.com/v2/search"),
        getApiKey: () => env.TENOR_API_KEY,
        apiKeyQueryParam: "key",
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
        mapResponse: (json): AssetIndexEntry[] => {
          const results = ((json as { results?: unknown[] })?.results ?? []);
          return results.slice(0, 24).map((raw) => {
            const r = raw as {
              id: string;
              content_description?: string;
              itemurl?: string;
              media_formats?: { tinygif?: { url?: string }; gif?: { url?: string } };
            };
            const url = r.media_formats?.tinygif?.url ?? r.media_formats?.gif?.url;
            return {
              id: `tenor:${r.id}`,
              providerId: "tenor",
              category: "motion_media",
              kind: "gif",
              name: r.content_description || `Tenor GIF ${r.id}`,
              summary: "Animated GIF via Tenor (requires Powered By Tenor attribution).",
              tags: ["gif", "tenor", "animation"],
              styleTags: ["playful"],
              targetStacks: ["vanilla", "react"],
              license: {
                spdx: "LicenseRef-Tenor",
                tier: "free_api_no_redistribute",
                attributionText: "Powered By Tenor",
              },
              ...(url ? { preview: { type: "image", url } } : {}),
              version: "live",
              recipeSummary: { type: "remote_url_ref" },
              provenance: {
                ...(r.itemurl ? { upstreamUrl: r.itemurl } : {}),
                adaptedByProjectOs: false,
                trustTier: "curated",
              },
            };
          });
        },
      }),
    );
  }

  // ── GIPHY (BYOK / Proxy-Only, M6) ────────────────────────────────────────
  {
    const base = withProxyMode(findDescriptor("giphy"), options.proxyBaseUrl);
    providers.push(
      new ProxyApiAssetProvider({
        descriptor: base.descriptor,
        searchEndpoint: base.endpoint("https://api.giphy.com/v1/gifs/search"),
        getApiKey: () => env.GIPHY_API_KEY,
        apiKeyQueryParam: "api_key",
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
        mapResponse: (json): AssetIndexEntry[] => {
          const data = ((json as { data?: unknown[] })?.data ?? []);
          return data.slice(0, 24).map((raw) => {
            const r = raw as {
              id: string;
              title?: string;
              url?: string;
              images?: { fixed_height_small?: { url?: string } };
            };
            return {
              id: `giphy:${r.id}`,
              providerId: "giphy",
              category: "motion_media",
              kind: "gif",
              name: r.title || `GIPHY ${r.id}`,
              summary: "Animated GIF via GIPHY (requires Powered By GIPHY attribution).",
              tags: ["gif", "giphy", "animation"],
              styleTags: ["playful"],
              targetStacks: ["vanilla", "react"],
              license: {
                spdx: "LicenseRef-GIPHY",
                tier: "free_api_no_redistribute",
                attributionText: "Powered By GIPHY",
              },
              ...(r.images?.fixed_height_small?.url
                ? { preview: { type: "image", url: r.images.fixed_height_small.url } }
                : {}),
              version: "live",
              recipeSummary: { type: "remote_url_ref" },
              provenance: {
                ...(r.url ? { upstreamUrl: r.url } : {}),
                adaptedByProjectOs: false,
                trustTier: "curated",
              },
            };
          });
        },
      }),
    );
  }

  // ── Freesound Audio (BYOK / Proxy-Only, M6) ──────────────────────────────
  {
    const base = withProxyMode(findDescriptor("freesound"), options.proxyBaseUrl);
    providers.push(
      new ProxyApiAssetProvider({
        descriptor: base.descriptor,
        searchEndpoint: base.endpoint(
          'https://freesound.org/apiv2/search/text/?filter=license:("Creative Commons 0" OR "Attribution")&fields=id,name,username,license,url',
        ),
        getApiKey: () => env.FREESOUND_API_KEY,
        apiKeyQueryParam: "token",
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
        mapResponse: (json): AssetIndexEntry[] => {
          const results = ((json as { results?: unknown[] })?.results ?? []);
          return results.slice(0, 20).map((raw) => {
            const r = raw as {
              id: number;
              name: string;
              username?: string;
              license?: string;
              url?: string;
            };
            const isCc0 = (r.license ?? "").includes("zero");
            return {
              id: `freesound:${r.id}`,
              providerId: "freesound",
              category: "motion_media",
              kind: "audio_sfx",
              name: r.name,
              summary: `Audio by ${r.username ?? "Freesound user"} via Freesound.`,
              tags: ["audio", "sfx", "freesound"],
              styleTags: [],
              targetStacks: ["vanilla", "react"],
              license: {
                spdx: isCc0 ? "CC0-1.0" : "CC-BY-4.0",
                tier: isCc0 ? "oss_permissive" : "oss_attribution",
                attributionText: `${r.name} by ${r.username ?? "Freesound user"}`,
              },
              version: "live",
              recipeSummary: { type: "remote_url_ref" },
              provenance: {
                ...(r.url ? { upstreamUrl: r.url } : {}),
                adaptedByProjectOs: false,
                trustTier: "community",
              },
            };
          });
        },
      }),
    );
  }

  // ── AmbientCG PBR Textures (CC0, M6) ─────────────────────────────────────
  {
    const base = withProxyMode(findDescriptor("ambientcg"), options.proxyBaseUrl);
    providers.push(
      new ProxyApiAssetProvider({
        descriptor: base.descriptor,
        searchEndpoint: base.endpoint(
          "https://ambientcg.com/api/v2/full_json?include=imageData",
        ),
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
        mapResponse: (json): AssetIndexEntry[] => {
          const found = ((json as { foundAssets?: unknown[] })?.foundAssets ?? []);
          return found.slice(0, 20).map((raw) => {
            const r = raw as {
              assetId: string;
              displayName?: string;
              dataType?: string;
              previewImage?: Record<string, string>;
              shortLink?: string;
            };
            const thumb = r.previewImage
              ? Object.values(r.previewImage)[0]
              : undefined;
            return {
              id: `ambientcg:${r.assetId}`,
              providerId: "ambientcg",
              category: "visual",
              kind: "pattern_texture",
              name: r.displayName || r.assetId,
              summary: `CC0 ${r.dataType ?? "PBR"} texture from AmbientCG.`,
              tags: ["texture", "pbr", "cc0", r.assetId.toLowerCase()],
              styleTags: ["3d", "texture"],
              targetStacks: ["threejs", "vanilla"],
              license: { spdx: "CC0-1.0", tier: "oss_permissive" },
              ...(thumb ? { preview: { type: "image", url: thumb } } : {}),
              version: "live",
              recipeSummary: { type: "remote_url_ref" },
              provenance: {
                ...(r.shortLink ? { upstreamUrl: r.shortLink } : {}),
                adaptedByProjectOs: false,
                trustTier: "curated",
              },
            };
          });
        },
      }),
    );
  }

  return providers;
}
