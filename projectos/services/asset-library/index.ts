import { promises as fs } from "node:fs";
import path from "node:path";
import {
  AssetSearchQuerySchema,
  CapturePrivateAssetRequestSchema,
  InstallAssetRequestSchema,
  LOCAL_WORKSPACE_PROVIDER_ID,
  PERSONAL_ASSET_PACK_ID,
  PERSONAL_GLOBAL_PROVIDER_ID,
  PromoteAssetRequestSchema,
  REPO_ASSET_PACK_ID,
  UpdatePrivateAssetRequestSchema,
  type AssetCacheStats,
  type AssetIndexEntry,
  type AssetItemDetail,
  type AssetPackManifest,
  type AssetProviderDescriptor,
  type AssetRegistryRuntimeMode,
  type AssetSearchQuery,
  type AssetSearchResult,
  type CapturePrivateAssetRequest,
  type InstallAssetRequest,
  type InstallAssetResult,
  type PromoteAssetRequest,
  type RepoAssetScanCandidate,
  type UpdatePrivateAssetRequest,
} from "../../contracts/asset-library.js";
import type { McpDnsLookup } from "../mcp/mcp-http-guard.js";
import {
  ASSET_PROVIDER_MATRIX,
  BUNDLED_ASSET_PACKS,
} from "./bundled-catalog.js";
import {
  AssetDiskCache,
  DEFAULT_ASSET_CACHE_MAX_BYTES,
  MemoryLruCache,
  defaultAssetCacheDir,
  defaultPersonalAssetsDir,
  readAssetAttributionFile,
  recordAssetAttributionIfNeeded,
  renderCreditsMarkdown,
  upsertAssetLockEntry,
} from "./cache.js";
import { AssetProviderRouter, type AssetRegistryProvider } from "./provider.js";
import { BundledAssetProvider } from "./providers/bundled-provider.js";
import { CloudCdnAssetProvider } from "./providers/cloud-cdn-provider.js";
import { FontsourceAssetProvider } from "./providers/fontsource-provider.js";
import { IconifyAssetProvider } from "./providers/iconify-provider.js";
import { LocalWorkspaceAssetProvider } from "./providers/local-workspace-provider.js";
import { PersonalAssetProvider } from "./providers/personal-asset-provider.js";
import { ShadcnRegistryProvider } from "./providers/shadcn-registry-provider.js";
import { createDefaultSiteProviders } from "./providers/site-providers.js";
import { detectRepoDesignSystemFromWorkspace } from "../repo-design-system-service.js";
import {
  assertSha256Matches,
  resolveSafeWorkspacePath,
  sanitizeSvg,
} from "./security.js";

export interface AssetLibraryServiceOptions {
  mode?: AssetRegistryRuntimeMode;
  cacheDir?: string;
  cacheMaxBytes?: number;
  /** Override `~/.projectos/assets/` directory for the personal global library. */
  personalAssetsDir?: string;
  cloudCdnUrl?: string;
  cloudPublicKeySpkiBase64?: string;
  proxyBaseUrl?: string;
  fetchImpl?: typeof fetch;
  resolveDns?: McpDnsLookup;
  allowHttpForTest?: boolean;
  /** Set false in focused tests to skip registering extra P1/P2 site providers. */
  includeSiteProviders?: boolean;
}

/**
 * Facade service coordinating AssetProviderRouter, L1/L2/L3 caches, license
 * attribution logging, lockfiles, and lazy single-item installation.
 */
export class AssetLibraryService {
  readonly router: AssetProviderRouter;
  readonly diskCache: AssetDiskCache;
  private readonly personalProvider: PersonalAssetProvider;
  private readonly queryCache = new MemoryLruCache<AssetSearchResult>();
  private readonly bundledProvider = new BundledAssetProvider();

  constructor(options: AssetLibraryServiceOptions = {}) {
    const mode = options.mode ?? "dev";
    this.router = new AssetProviderRouter(mode);
    this.diskCache = new AssetDiskCache(
      options.cacheDir ?? defaultAssetCacheDir(),
      options.cacheMaxBytes ?? DEFAULT_ASSET_CACHE_MAX_BYTES,
    );
    this.personalProvider = new PersonalAssetProvider(
      options.personalAssetsDir ?? defaultPersonalAssetsDir(),
    );

    this.router.register(this.bundledProvider);

    // Register P0 lazy-fetch upstream providers for dev mode
    this.router.register(
      new IconifyAssetProvider({
        cache: this.diskCache,
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
      }),
    );
    this.router.register(
      new ShadcnRegistryProvider({
        cache: this.diskCache,
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
      }),
    );
    this.router.register(
      new FontsourceAssetProvider({
        cache: this.diskCache,
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
      }),
    );

    if (options.includeSiteProviders !== false) {
      for (const siteProvider of createDefaultSiteProviders({
        cache: this.diskCache,
        proxyBaseUrl: options.proxyBaseUrl,
        fetchImpl: options.fetchImpl,
        resolveDns: options.resolveDns,
      })) {
        this.router.register(siteProvider);
      }
    }

    if (options.cloudCdnUrl && options.cloudPublicKeySpkiBase64) {
      this.router.register(
        new CloudCdnAssetProvider({
          baseUrl: options.cloudCdnUrl,
          publicKeySpkiBase64: options.cloudPublicKeySpkiBase64,
          cache: this.diskCache,
          fetchImpl: options.fetchImpl,
          resolveDns: options.resolveDns,
          allowHttpForTest: options.allowHttpForTest,
        }),
      );
    }
  }

  registerProvider(provider: AssetRegistryProvider): void {
    this.router.register(provider);
    this.queryCache.clear();
  }

  setMode(mode: AssetRegistryRuntimeMode): void {
    this.router.setMode(mode);
    this.queryCache.clear();
  }

  getMode(): AssetRegistryRuntimeMode {
    return this.router.getMode();
  }

  /** Returns the full provider matrix merged with live registered statuses. */
  listProviders(): AssetProviderDescriptor[] {
    const live = new Map(
      this.router.listDescriptors().map((d) => [d.id, d]),
    );
    const merged: AssetProviderDescriptor[] = [];
    for (const entry of ASSET_PROVIDER_MATRIX) {
      merged.push(live.get(entry.id) ?? entry);
      live.delete(entry.id);
    }
    for (const extra of live.values()) {
      merged.push(extra);
    }
    return merged;
  }

  listPacks(): AssetPackManifest[] {
    return [...BUNDLED_ASSET_PACKS];
  }

  /**
   * Returns curated packs prefixed with the dynamic repository-scoped asset pack
   * when a real workspace root is provided.
   */
  async listPacksForWorkspace(
    workspaceRoot?: string,
  ): Promise<AssetPackManifest[]> {
    const packs: AssetPackManifest[] = [];
    if (workspaceRoot && !workspaceRoot.startsWith("mock://")) {
      const local = new LocalWorkspaceAssetProvider(workspaceRoot);
      packs.push(await local.toPackManifest());
    }
    const personalCount = await this.personalProvider.count().catch(() => 0);
    if (personalCount > 0) {
      packs.push(await this.personalProvider.toPackManifest());
    }
    packs.push(...BUNDLED_ASSET_PACKS);
    return packs;
  }

  getPack(packId: string): AssetPackManifest | undefined {
    return BUNDLED_ASSET_PACKS.find((p) => p.id === packId);
  }

  private rankSearchEntry(entry: AssetIndexEntry): number {
    if (entry.providerId === LOCAL_WORKSPACE_PROVIDER_ID) {
      return entry.provenance.origin === "external_installed" ? 1 : 0;
    }
    if (entry.providerId === PERSONAL_GLOBAL_PROVIDER_ID) {
      return 2;
    }
    return 3;
  }

  async search(
    rawQuery: Partial<AssetSearchQuery> = {},
    workspaceRoot?: string,
  ): Promise<AssetSearchResult> {
    const parsed = AssetSearchQuerySchema.parse(rawQuery);
    const scope = parsed.scope ?? (parsed.origin ? "repo" : "all");
    const hasRealWorkspace = Boolean(
      workspaceRoot && !workspaceRoot.startsWith("mock://"),
    );
    const cacheKey = JSON.stringify({
      parsed,
      scope,
      mode: this.router.getMode(),
      workspaceRoot: workspaceRoot ?? "",
    });
    const hit = this.queryCache.get(cacheKey);
    if (hit) return hit;

    // Expand packIds into providerIds filter when supplied
    let effectiveQuery = parsed;
    if (parsed.packIds && parsed.packIds.length > 0 && !parsed.providerIds) {
      const providerSet = new Set<string>();
      let hasExternalPack = false;
      for (const packId of parsed.packIds) {
        if (packId === REPO_ASSET_PACK_ID) {
          providerSet.add(LOCAL_WORKSPACE_PROVIDER_ID);
          continue;
        }
        if (packId === PERSONAL_ASSET_PACK_ID) {
          providerSet.add(PERSONAL_GLOBAL_PROVIDER_ID);
          continue;
        }
        const pack = this.getPack(packId);
        if (!pack) continue;
        hasExternalPack = true;
        for (const pid of pack.providers) providerSet.add(pid);
      }
      if (hasExternalPack) providerSet.add("bundled");
      effectiveQuery = { ...parsed, providerIds: Array.from(providerSet) };
    }

    const explicitProviders = effectiveQuery.providerIds;
    const allowsLocalByProvider =
      !explicitProviders ||
      explicitProviders.length === 0 ||
      explicitProviders.includes(LOCAL_WORKSPACE_PROVIDER_ID);
    const allowsPersonalByProvider =
      !explicitProviders ||
      explicitProviders.length === 0 ||
      explicitProviders.includes(PERSONAL_GLOBAL_PROVIDER_ID);
    const externalProviderIds = explicitProviders?.filter(
      (pid) =>
        pid !== LOCAL_WORKSPACE_PROVIDER_ID &&
        pid !== PERSONAL_GLOBAL_PROVIDER_ID,
    );
    const allowsExternalByProvider =
      !explicitProviders ||
      explicitProviders.length === 0 ||
      (externalProviderIds !== undefined && externalProviderIds.length > 0);

    const shouldQueryLocal =
      hasRealWorkspace &&
      (scope === "all" || scope === "repo") &&
      allowsLocalByProvider;
    const shouldQueryPersonal =
      (scope === "all" || scope === "personal") && allowsPersonalByProvider;
    const shouldQueryExternal =
      (scope === "all" || scope === "external") && allowsExternalByProvider;

    let localHits: AssetIndexEntry[] = [];
    let personalHits: AssetIndexEntry[] = [];
    const sourcesQueried: string[] = [];
    const warnings: string[] = [];

    if (shouldQueryLocal && workspaceRoot) {
      const localProvider = new LocalWorkspaceAssetProvider(workspaceRoot);
      localHits = await localProvider.search(effectiveQuery).catch(() => []);
      if (localHits.length > 0 || scope === "repo") {
        sourcesQueried.push(LOCAL_WORKSPACE_PROVIDER_ID);
      }
    }

    if (shouldQueryPersonal) {
      personalHits = await this.personalProvider
        .search(effectiveQuery)
        .catch(() => []);
      if (personalHits.length > 0 || scope === "personal") {
        sourcesQueried.push(PERSONAL_GLOBAL_PROVIDER_ID);
      }
    }

    const hasPrivateMerge = shouldQueryLocal || shouldQueryPersonal;
    let externalItems: AssetIndexEntry[] = [];
    let externalTotal = 0;

    if (shouldQueryExternal) {
      const windowSize = Math.min(100, parsed.offset + parsed.limit);
      const externalQuery: AssetSearchQuery = {
        ...effectiveQuery,
        ...(externalProviderIds ? { providerIds: externalProviderIds } : {}),
        offset: hasPrivateMerge ? 0 : parsed.offset,
        limit: hasPrivateMerge ? windowSize : parsed.limit,
      };
      const extResult = await this.router.search(externalQuery);
      externalItems = extResult.items;
      externalTotal = extResult.total;
      sourcesQueried.push(...extResult.sourcesQueried);
      warnings.push(...extResult.warnings);
    }

    let result: AssetSearchResult;
    if (!hasPrivateMerge) {
      result = {
        items: externalItems,
        total: externalTotal,
        mode: this.router.getMode(),
        sourcesQueried,
        warnings,
      };
    } else {
      const mergedMap = new Map<string, AssetIndexEntry>();
      for (const item of localHits) mergedMap.set(item.id, item);
      for (const item of personalHits) {
        if (!mergedMap.has(item.id)) mergedMap.set(item.id, item);
      }
      const privateCount = mergedMap.size;
      let duplicateCount = 0;
      for (const item of externalItems) {
        if (mergedMap.has(item.id)) duplicateCount += 1;
        else mergedMap.set(item.id, item);
      }
      const merged = Array.from(mergedMap.values()).sort(
        (a, b) => this.rankSearchEntry(a) - this.rankSearchEntry(b),
      );
      const total = shouldQueryExternal
        ? Math.max(merged.length, privateCount + externalTotal - duplicateCount)
        : merged.length;
      result = {
        items: merged.slice(parsed.offset, parsed.offset + parsed.limit),
        total,
        mode: this.router.getMode(),
        sourcesQueried,
        warnings,
      };
    }

    this.queryCache.set(cacheKey, result);
    return result;
  }

  async getItem(
    itemId: string,
    workspaceRoot?: string,
  ): Promise<AssetItemDetail | null> {
    if (workspaceRoot && itemId.startsWith("local-workspace:")) {
      const local = new LocalWorkspaceAssetProvider(workspaceRoot);
      return local.getItem(itemId);
    }
    if (itemId.startsWith(`${PERSONAL_GLOBAL_PROVIDER_ID}:`)) {
      return this.personalProvider.getItem(itemId);
    }
    return this.router.getItem(itemId);
  }

  /**
   * Installs a single asset into a project workspace.
   * - Writes inline/downloaded files directly (with SVG sanitization & SHA-256 checks).
   * - Never executes `npm install` or `npx` automatically; returns them in `pendingCommands`
   *   so the caller / Harness routes them through existing command approval.
   * - Updates `.projectos/asset-lock.json` and `.projectos/asset-attributions.json`.
   */
  async install(
    workspaceRoot: string,
    rawRequest: Partial<InstallAssetRequest> & { id: string },
  ): Promise<InstallAssetResult> {
    const req = InstallAssetRequestSchema.parse(rawRequest);
    const item = await this.getItem(req.id, workspaceRoot);
    if (!item) {
      return {
        ok: false,
        id: req.id,
        dryRun: req.dryRun,
        writtenFiles: [],
        pendingCommands: [],
        attributionRecorded: false,
        warnings: [`Asset not found: ${req.id}`],
      };
    }

    const writtenFiles: string[] = [];
    const pendingCommands: string[] = [];
    const warnings: string[] = [];

    if (item.license.tier === "source_available_restricted") {
      warnings.push(
        `Restricted license (${item.license.spdx}): ${item.license.notes ?? "Review terms before commercial redistribution."}`,
      );
    }
    if (item.license.trademarkNotice) {
      warnings.push(item.license.trademarkNotice);
    }

    const writeFileIfAllowed = async (
      relPath: string,
      rawContent: string | Buffer,
    ) => {
      const abs = resolveSafeWorkspacePath(workspaceRoot, relPath);
      const isSvg = relPath.toLowerCase().endsWith(".svg");
      const content: string | Buffer =
        isSvg
          ? sanitizeSvg(
              Buffer.isBuffer(rawContent)
                ? rawContent.toString("utf8")
                : rawContent,
            )
          : rawContent;
      if (!req.overwrite) {
        const exists = await fs
          .access(abs)
          .then(() => true)
          .catch(() => false);
        if (exists) {
          warnings.push(`Skipped existing file (set overwrite=true to replace): ${relPath}`);
          return;
        }
      }
      if (!req.dryRun) {
        await fs.mkdir(path.dirname(abs), { recursive: true });
        if (Buffer.isBuffer(content)) {
          await fs.writeFile(abs, content);
        } else {
          await fs.writeFile(abs, content, "utf8");
        }
      }
      writtenFiles.push(relPath);
    };

    const { recipe } = item;
    switch (recipe.type) {
      case "npm_install": {
        const flag = recipe.dev ? " -D" : "";
        pendingCommands.push(`npm install${flag} ${recipe.packages.join(" ")}`);
        break;
      }
      case "shadcn_registry": {
        pendingCommands.push(`npx shadcn@latest add ${recipe.itemName}`);
        break;
      }
      case "font_import": {
        if (recipe.fontsourcePkg) {
          pendingCommands.push(`npm install ${recipe.fontsourcePkg}`);
        } else if (recipe.googleFontsCssUrl) {
          warnings.push(`Link stylesheet in HTML: ${recipe.googleFontsCssUrl}`);
        }
        break;
      }
      case "inline_snippet": {
        const target =
          req.targetPath ||
          recipe.targetHint ||
          `src/assets/${item.id.replace(/[^a-zA-Z0-9._-]+/g, "-")}.${recipe.language}`;
        await writeFileIfAllowed(target, recipe.code);
        break;
      }
      case "css_token": {
        const target =
          req.targetPath || recipe.targetHint || "src/styles/asset-tokens.css";
        if (recipe.inlineContent) {
          await writeFileIfAllowed(target, recipe.inlineContent);
        }
        break;
      }
      case "file_copy": {
        for (const f of recipe.files) {
          const rel = req.targetPath
            ? recipe.files.length === 1
              ? req.targetPath
              : path.posix.join(req.targetPath, path.posix.basename(f.path))
            : f.path;
          if (f.inlineContent !== undefined) {
            const payload: string | Buffer =
              f.encoding === "base64"
                ? Buffer.from(f.inlineContent, "base64")
                : f.inlineContent;
            if (f.sha256) {
              assertSha256Matches(payload, f.sha256, f.path);
            }
            await writeFileIfAllowed(rel, payload);
          } else {
            warnings.push(`Remote payload file requires explicit fetch: ${f.path}`);
          }
        }
        break;
      }
      case "remote_url_ref": {
        warnings.push(`Reference URL (index-only / proxy): ${recipe.url}`);
        break;
      }
      case "mcp_fetch": {
        warnings.push(
          `Invoke MCP tool ${recipe.serverId}/${recipe.toolName} to fetch this asset.`,
        );
        break;
      }
      case "workspace_ref": {
        for (const cmd of recipe.pendingCommands) {
          pendingCommands.push(cmd);
        }
        const reuseLines: string[] = [
          `This asset already exists in the repository (live workspace_ref). Reuse it directly instead of copying or rewriting.`,
          `Paths: ${recipe.paths.join(", ")}`,
        ];
        if (recipe.importHint) {
          reuseLines.push(`Import hint: ${recipe.importHint}`);
        }
        if (recipe.exports.length > 0) {
          reuseLines.push(`Exports: ${recipe.exports.join(", ")}`);
        }
        if (item.adaptationBrief) {
          reuseLines.push(item.adaptationBrief);
        }
        if (item.provenance.health === "missing") {
          warnings.push(
            `Referenced file(s) missing in workspace: ${recipe.paths.join(", ")}. Rebind or remove this repo asset.`,
          );
        } else if (item.provenance.health === "modified") {
          warnings.push(
            `Referenced file(s) were modified since last recorded; inspect the latest source before reusing.`,
          );
        }
        return {
          ok: item.provenance.health !== "missing",
          id: item.id,
          dryRun: req.dryRun,
          writtenFiles: [],
          pendingCommands,
          adaptationBrief: reuseLines.join("\n"),
          attributionRecorded: false,
          warnings,
        };
      }
    }

    if (item.peerDependencies.length > 0) {
      pendingCommands.push(`npm install ${item.peerDependencies.join(" ")}`);
    }

    // Auto-detect repository design system and append targeted adaptation advice.
    const dsNotes: string[] = [];
    if (item.adaptationBrief) dsNotes.push(item.adaptationBrief);
    try {
      const ds = detectRepoDesignSystemFromWorkspace(workspaceRoot);
      const isTailwindAsset = item.targetStacks.includes("tailwind");
      if (isTailwindAsset && !ds.hasTailwind && item.category === "ui_system") {
        dsNotes.push(
          "Repository does not appear to use Tailwind CSS: keep structure/accessibility intact and convert utility classes to the repository's existing CSS Modules / design tokens instead of installing Tailwind.",
        );
      }
      if (ds.hasShadcn && ds.uiComponentsDir && item.kind === "ui_component") {
        dsNotes.push(
          `Repository already uses shadcn/ui under "${ds.uiComponentsDir}". Reuse or align with existing components there.`,
        );
      }
      if (!ds.hasMotion && item.kind === "motion_preset") {
        dsNotes.push(
          "Repository has no motion library detected; prefer pure CSS transitions/keyframes with prefers-reduced-motion.",
        );
      }
    } catch {
      // Ignore probe errors on non-standard workspaces
    }
    const mergedAdaptationBrief =
      dsNotes.length > 0 ? dsNotes.join("\n") : undefined;

    let attributionRecorded = false;
    if (!req.dryRun) {
      await upsertAssetLockEntry(workspaceRoot, {
        id: item.id,
        providerId: item.providerId,
        version: item.version,
        ...(item.sha256 ? { sha256: item.sha256 } : {}),
        installedAt: new Date().toISOString(),
        writtenFiles,
        pendingCommands,
      });
      attributionRecorded = await recordAssetAttributionIfNeeded(
        workspaceRoot,
        item,
      );
      if (item.providerId !== LOCAL_WORKSPACE_PROVIDER_ID) {
        const local = new LocalWorkspaceAssetProvider(workspaceRoot);
        await local
          .recordInstalledAsset(item, {
            writtenFiles,
            pendingCommands,
            adaptationBrief: mergedAdaptationBrief,
          })
          .catch(() => null);
        this.queryCache.clear();
      }
    }

    return {
      ok: true,
      id: item.id,
      dryRun: req.dryRun,
      writtenFiles,
      pendingCommands,
      ...(mergedAdaptationBrief ? { adaptationBrief: mergedAdaptationBrief } : {}),
      attributionRecorded,
      warnings,
    };
  }

  async capturePrivateAsset(
    workspaceRoot: string,
    rawRequest: CapturePrivateAssetRequest,
  ): Promise<AssetItemDetail> {
    const req = CapturePrivateAssetRequestSchema.parse(rawRequest);
    const local = new LocalWorkspaceAssetProvider(workspaceRoot);
    const created = await local.capture(req);
    this.queryCache.clear();
    return created;
  }

  async updatePrivateAsset(
    workspaceRoot: string,
    rawRequest: UpdatePrivateAssetRequest,
  ): Promise<AssetItemDetail | null> {
    const req = UpdatePrivateAssetRequestSchema.parse(rawRequest);
    const local = new LocalWorkspaceAssetProvider(workspaceRoot);
    const updated = await local.update(req);
    this.queryCache.clear();
    return updated;
  }

  async deletePrivateAsset(
    workspaceRoot: string,
    itemId: string,
  ): Promise<boolean> {
    const local = new LocalWorkspaceAssetProvider(workspaceRoot);
    const removed = await local.remove(itemId);
    if (removed) this.queryCache.clear();
    return removed;
  }

  async scanRepoAssets(
    workspaceRoot: string,
  ): Promise<RepoAssetScanCandidate[]> {
    const local = new LocalWorkspaceAssetProvider(workspaceRoot);
    return local.scanCandidates();
  }

  /**
   * Promotes a repository asset to the user-level personal global library
   * (`~/.projectos/assets/`), materializing live `workspace_ref` files into a
   * portable snapshot (utf8 text / base64 binary).
   */
  async promoteToPersonalLibrary(
    workspaceRoot: string,
    rawRequest: PromoteAssetRequest,
  ): Promise<AssetItemDetail> {
    const req = PromoteAssetRequestSchema.parse(rawRequest);
    const local = new LocalWorkspaceAssetProvider(workspaceRoot);
    const source = await local.getItem(req.id);
    if (!source) {
      throw new Error(`Repo asset not found: ${req.id}`);
    }
    const promoted = await this.personalProvider.materializeAndSave(
      source,
      workspaceRoot,
      {
        name: req.name,
        summary: req.summary,
        tags: req.tags,
        sourceRepoName: req.sourceRepoName,
      },
    );
    this.queryCache.clear();
    return promoted;
  }

  async deletePersonalAsset(itemId: string): Promise<boolean> {
    const removed = await this.personalProvider.remove(itemId);
    if (removed) this.queryCache.clear();
    return removed;
  }

  async generateCreditsMarkdown(workspaceRoot: string): Promise<string> {
    const file = await readAssetAttributionFile(workspaceRoot);
    return renderCreditsMarkdown(file);
  }

  async getCacheStats(): Promise<AssetCacheStats> {
    return this.diskCache.stats();
  }

  async clearCache(): Promise<void> {
    this.queryCache.clear();
    await this.diskCache.clear();
  }
}

export * from "./bundled-catalog.js";
export * from "./cache.js";
export * from "./provider.js";
export * from "./security.js";
