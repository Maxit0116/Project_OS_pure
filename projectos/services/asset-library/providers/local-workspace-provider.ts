import { promises as fs } from "node:fs";
import path from "node:path";
import {
  AssetItemDetailSchema,
  LOCAL_WORKSPACE_PROVIDER_ID,
  REPO_ASSET_PACK_ID,
  type AssetCatalogEnvelope,
  type AssetCategory,
  type AssetHealthStatus,
  type AssetIndexEntry,
  type AssetItemDetail,
  type AssetKind,
  type AssetOrigin,
  type AssetPackManifest,
  type AssetPreview,
  type AssetProviderDescriptor,
  type AssetSearchQuery,
  type CapturePrivateAssetRequest,
  type RepoAssetScanCandidate,
  type UpdatePrivateAssetRequest,
} from "../../../contracts/asset-library.js";
import { detectRepoDesignSystemFromWorkspace } from "../../repo-design-system-service.js";
import {
  ALL_ASSET_KINDS,
  matchesAssetSearch,
  stripToIndexEntry,
} from "../bundled-catalog.js";
import { projectPrivateAssetsDir } from "../cache.js";
import type { AssetRegistryProvider, FetchedAssetPayload } from "../provider.js";
import {
  resolveSafeWorkspacePath,
  sanitizeSvg,
  sha256Hex,
} from "../security.js";

const STYLE_EXTENSIONS = new Set([".css", ".scss", ".sass", ".less", ".styl"]);
const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".vue",
  ".svelte",
  ".json",
  ".yaml",
  ".yml",
  ".md",
  ".mdx",
  ".html",
  ".svg",
  ".sql",
  ".graphql",
  ".gql",
]);
const BINARY_IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".avif",
  ".gif",
  ".ico",
]);
const FONT_EXTENSIONS = new Set([".woff2", ".woff", ".ttf", ".otf"]);
const AUDIO_EXTENSIONS = new Set([".mp3", ".ogg", ".wav", ".m4a", ".flac"]);
const MODEL_3D_EXTENSIONS = new Set([".glb", ".gltf"]);
const VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".mov"]);

const MAX_INLINE_SVG_BYTES = 60_000;
const MAX_SCAN_CANDIDATES = 80;
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  ".git",
  ".next",
  ".nuxt",
  ".projectos",
  "coverage",
]);

function slugify(name: string): string {
  const clean = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5._-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return clean || `asset-${Date.now()}`;
}

function normalizeRelPath(rel: string): string {
  return rel.replace(/\\/gu, "/").replace(/^\.\//u, "");
}

function classifySingleMediaType(
  relPath: string,
): "code" | "style" | "binary" {
  const ext = path.posix.extname(relPath).toLowerCase();
  if (STYLE_EXTENSIONS.has(ext)) return "style";
  if (CODE_EXTENSIONS.has(ext)) return "code";
  return "binary";
}

function classifyMediaType(
  paths: readonly string[],
): "code" | "style" | "binary" | "mixed" {
  const seen = new Set(paths.map(classifySingleMediaType));
  if (seen.size === 1) {
    return seen.values().next().value!;
  }
  return "mixed";
}

function extractExports(source: string): string[] {
  const names = new Set<string>();
  const re =
    /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source)) !== null) {
    if (match[1]) names.add(match[1]);
    if (names.size >= 16) break;
  }
  return Array.from(names);
}

function stripCodeExtension(relPath: string): string {
  return relPath.replace(/\.(tsx|ts|jsx|js|mjs|cjs)$/u, "");
}

function inferImportHint(
  primaryPath: string,
  exportsList: readonly string[],
  hasDefaultExport: boolean,
): string | undefined {
  const ext = path.posix.extname(primaryPath).toLowerCase();
  const norm = normalizeRelPath(primaryPath);
  if (STYLE_EXTENSIONS.has(ext)) {
    return `import './${norm}'`;
  }
  if ([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].includes(ext)) {
    const spec = stripCodeExtension(norm);
    const importPath = `./${spec}`;
    if (exportsList.length > 0) {
      if (hasDefaultExport && exportsList.length === 1) {
        return `import ${exportsList[0]} from '${importPath}'`;
      }
      return `import { ${exportsList.slice(0, 4).join(", ")} } from '${importPath}'`;
    }
    return `import '${importPath}'`;
  }
  if (ext === ".svg" || BINARY_IMAGE_EXTENSIONS.has(ext)) {
    return `// Reference asset: ${norm}`;
  }
  return undefined;
}

function humanizeFileName(relPath: string): string {
  const base = path.posix.basename(relPath, path.posix.extname(relPath));
  return base
    .replace(/\.module$/u, "")
    .replace(/[-_.]+/gu, " ")
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .trim();
}

function isIgnoredSourceFile(fileName: string): boolean {
  return (
    fileName.startsWith(".") ||
    /\.(test|spec|stories|story)\.[a-z0-9]+$/iu.test(fileName) ||
    fileName.endsWith(".d.ts") ||
    fileName === "index.ts" ||
    fileName === "index.tsx" ||
    fileName === "index.js" ||
    fileName === "index.jsx"
  );
}

interface StoredRecord {
  fileName: string;
  detail: AssetItemDetail;
}

export interface RecordedInstallInfo {
  writtenFiles: string[];
  pendingCommands: string[];
  adaptationBrief?: string | undefined;
}

export class LocalWorkspaceAssetProvider implements AssetRegistryProvider {
  readonly mode = "local-workspace" as const;
  readonly descriptor: AssetProviderDescriptor = {
    id: LOCAL_WORKSPACE_PROVIDER_ID,
    name: "Repo & Private Assets",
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

  private async loadRecords(): Promise<StoredRecord[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.assetsDir);
    } catch {
      return [];
    }
    const records: StoredRecord[] = [];
    for (const fileName of entries.sort()) {
      if (!fileName.endsWith(".asset.json")) continue;
      try {
        const raw = await fs.readFile(path.join(this.assetsDir, fileName), "utf8");
        const parsed = AssetItemDetailSchema.safeParse(JSON.parse(raw));
        if (parsed.success) {
          records.push({ fileName, detail: parsed.data });
        }
      } catch {
        // skip unreadable/corrupt private asset files
      }
    }
    return records;
  }

  private async evaluateHealth(detail: AssetItemDetail): Promise<AssetItemDetail> {
    if (detail.recipe.type !== "workspace_ref") {
      return {
        ...detail,
        provenance: {
          ...detail.provenance,
          health: detail.provenance.health ?? "live",
        },
      };
    }

    let status: AssetHealthStatus = "live";
    for (const rel of detail.recipe.paths) {
      let abs: string;
      try {
        abs = resolveSafeWorkspacePath(this.workspaceRoot, rel);
      } catch {
        status = "missing";
        break;
      }
      try {
        const buf = await fs.readFile(abs);
        const expected = detail.recipe.fileHashes[rel];
        if (expected && sha256Hex(buf) !== expected) {
          status = "modified";
        }
      } catch {
        status = "missing";
        break;
      }
    }

    const origin: AssetOrigin | undefined =
      status === "modified" && detail.provenance.origin === "external_installed"
        ? "external_adapted"
        : detail.provenance.origin;

    return {
      ...detail,
      provenance: {
        ...detail.provenance,
        ...(origin ? { origin } : {}),
        health: status,
      },
    };
  }

  private async loadAllWithHealth(): Promise<AssetItemDetail[]> {
    const records = await this.loadRecords();
    return Promise.all(records.map((r) => this.evaluateHealth(r.detail)));
  }

  private async inspectPaths(relativePaths: readonly string[]): Promise<{
    paths: string[];
    fileHashes: Record<string, string>;
    exportsList: string[];
    importHint?: string | undefined;
    mediaType: "code" | "style" | "binary" | "mixed";
    preview?: AssetPreview | undefined;
  }> {
    const paths: string[] = [];
    const fileHashes: Record<string, string> = {};
    const exportsSet = new Set<string>();
    let hasDefaultExport = false;
    let preview: AssetPreview | undefined;

    for (const rawRel of relativePaths) {
      const norm = normalizeRelPath(rawRel);
      const abs = resolveSafeWorkspacePath(this.workspaceRoot, norm);
      const buf = await fs.readFile(abs);
      paths.push(norm);
      fileHashes[norm] = sha256Hex(buf);

      const ext = path.posix.extname(norm).toLowerCase();
      if ([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].includes(ext)) {
        const text = buf.toString("utf8");
        if (/\bexport\s+default\b/u.test(text)) hasDefaultExport = true;
        for (const sym of extractExports(text)) exportsSet.add(sym);
      } else if (ext === ".svg" && !preview && buf.byteLength <= MAX_INLINE_SVG_BYTES) {
        const clean = sanitizeSvg(buf.toString("utf8"));
        if (clean.length <= 65_536) {
          preview = { type: "svg_inline", inline: clean };
        }
      }
    }

    const exportsList = Array.from(exportsSet).slice(0, 64);
    const primaryPath = paths[0]!;
    const importHint = inferImportHint(primaryPath, exportsList, hasDefaultExport);
    return {
      paths,
      fileHashes,
      exportsList,
      importHint,
      mediaType: classifyMediaType(paths),
      preview,
    };
  }

  async count(): Promise<number> {
    const records = await this.loadRecords();
    return records.length;
  }

  async toPackManifest(): Promise<AssetPackManifest> {
    const records = await this.loadRecords();
    const pinnedItemIds = records.map((r) => r.detail.id).slice(0, 128);
    return {
      id: REPO_ASSET_PACK_ID,
      name: "Repo Assets",
      nameZh: "本仓库素材库",
      description:
        records.length > 0
          ? `${records.length} reusable asset(s) accumulated in this repository (live refs & installed external assets).`
          : "Reusable assets accumulated in this repository. External installs and captured files appear here automatically.",
      descriptionZh:
        records.length > 0
          ? `本仓库已沉淀 ${records.length} 个可复用素材（含自研活引用与已安装外部素材），优先复用。`
          : "本仓库专属素材库。安装外部素材或收录自研文件后会自动沉淀到这里，供后续开发优先复用。",
      version: "1.0.0",
      recommendedRoles: ["frontend", "fullstack", "ui-designer", "devtool"],
      targetStacks: [],
      styleBrief:
        "Prefer reusing existing assets in this repository via direct import (workspace_ref) before installing or writing duplicates.",
      providers: [LOCAL_WORKSPACE_PROVIDER_ID],
      pinnedItemIds,
      trustTier: "private",
    };
  }

  async listCatalog(): Promise<AssetCatalogEnvelope> {
    const items = await this.loadAllWithHealth();
    const now = new Date().toISOString();
    return {
      document: {
        schemaVersion: 1,
        catalogVersion: `local-${items.length}`,
        generatedAt: now,
        providers: [],
        packs: [await this.toPackManifest()],
        items: items.map(stripToIndexEntry),
      },
      source: "local-workspace",
      verified: true,
      fetchedAt: now,
    };
  }

  async search(query: AssetSearchQuery): Promise<AssetIndexEntry[]> {
    const items = await this.loadAllWithHealth();
    return items
      .map(stripToIndexEntry)
      .filter((entry) => {
        if (query.origin && entry.provenance.origin !== query.origin) {
          return false;
        }
        return matchesAssetSearch(entry, query);
      });
  }

  async getItem(itemId: string): Promise<AssetItemDetail | null> {
    const records = await this.loadRecords();
    const found = records.find((r) => r.detail.id === itemId);
    if (!found) return null;
    return this.evaluateHealth(found.detail);
  }

  async fetchPayload(): Promise<FetchedAssetPayload | null> {
    return null;
  }

  private async writeRecord(fileName: string, detail: AssetItemDetail): Promise<void> {
    await fs.mkdir(this.assetsDir, { recursive: true });
    // Strip transient health before persisting so disk stays clean
    const { health: _health, ...persistedProvenance } = detail.provenance;
    const persisted: AssetItemDetail = AssetItemDetailSchema.parse({
      ...detail,
      provenance: persistedProvenance,
    });
    const outFile = path.join(this.assetsDir, fileName);
    await fs.writeFile(outFile, `${JSON.stringify(persisted, null, 2)}\n`, "utf8");
  }

  async capture(req: CapturePrivateAssetRequest): Promise<AssetItemDetail> {
    const slug = slugify(req.name);
    const id = `${LOCAL_WORKSPACE_PROVIDER_ID}:${req.kind}/${slug}`;
    const mode = req.mode ?? "workspace_ref";
    const origin: AssetOrigin = req.origin ?? "self_authored";
    const records = await this.loadRecords();
    const existing = records.find((r) => r.detail.id === id);
    const fileName = existing?.fileName ?? `${req.kind}--${slug}.asset.json`;

    let detail: AssetItemDetail;
    if (mode === "snapshot") {
      const files: Array<{
        path: string;
        sha256: string;
        inlineContent: string;
        encoding: "utf8";
      }> = [];
      for (const rawRel of req.relativePaths) {
        const norm = normalizeRelPath(rawRel);
        const abs = resolveSafeWorkspacePath(this.workspaceRoot, norm);
        const content = await fs.readFile(abs, "utf8");
        files.push({
          path: norm,
          sha256: sha256Hex(content),
          inlineContent: content,
          encoding: "utf8",
        });
      }
      detail = AssetItemDetailSchema.parse({
        id,
        providerId: LOCAL_WORKSPACE_PROVIDER_ID,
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
        recipeSummary: {
          type: "file_copy",
          primaryPath: files[0]!.path,
        },
        provenance: {
          adaptedByProjectOs: false,
          trustTier: "private",
          origin,
          ...(req.upstreamId ? { upstreamId: req.upstreamId } : {}),
        },
        ...(req.adaptationBrief ? { adaptationBrief: req.adaptationBrief } : {}),
        peerDependencies: [],
        recipe: {
          type: "file_copy",
          targetHint: path.posix.dirname(files[0]!.path),
          files,
        },
      });
    } else {
      const inspected = await this.inspectPaths(req.relativePaths);
      const importHint = req.importHint?.trim() || inspected.importHint;
      const exportsList = req.exports ?? inspected.exportsList;
      detail = AssetItemDetailSchema.parse({
        id,
        providerId: LOCAL_WORKSPACE_PROVIDER_ID,
        category: req.category,
        kind: req.kind,
        name: req.name,
        ...(req.nameZh ? { nameZh: req.nameZh } : {}),
        summary: req.summary,
        tags: req.tags,
        styleTags: [],
        targetStacks: req.targetStacks,
        license: { spdx: "LicenseRef-Private", tier: "private" },
        ...(inspected.preview ? { preview: inspected.preview } : {}),
        version: "1.0.0",
        updatedAt: new Date().toISOString(),
        recipeSummary: {
          type: "workspace_ref",
          primaryPath: inspected.paths[0],
          ...(importHint ? { importHint: importHint.slice(0, 512) } : {}),
        },
        provenance: {
          adaptedByProjectOs: false,
          trustTier: "private",
          origin,
          ...(req.upstreamId ? { upstreamId: req.upstreamId } : {}),
        },
        ...(req.adaptationBrief ? { adaptationBrief: req.adaptationBrief } : {}),
        peerDependencies: [],
        recipe: {
          type: "workspace_ref",
          paths: inspected.paths,
          ...(importHint ? { importHint } : {}),
          exports: exportsList,
          fileHashes: inspected.fileHashes,
          mediaType: inspected.mediaType,
          pendingCommands: [],
        },
      });
    }

    await this.writeRecord(fileName, detail);
    return this.evaluateHealth(detail);
  }

  /**
   * Automatically records a successfully installed external asset into the
   * repository's reusable asset library.
   */
  async recordInstalledAsset(
    item: AssetItemDetail,
    info: RecordedInstallInfo,
  ): Promise<AssetItemDetail | null> {
    if (item.providerId === LOCAL_WORKSPACE_PROVIDER_ID) return null;
    // Skip reference-only installs that wrote nothing and have no pending commands
    if (info.writtenFiles.length === 0 && info.pendingCommands.length === 0) {
      return null;
    }

    const records = await this.loadRecords();
    const existing = records.find(
      (r) => r.detail.provenance.upstreamId === item.id,
    );
    const slug = slugify(item.id.replace(/[:/]+/gu, "-"));
    const id = existing?.detail.id ?? `${LOCAL_WORKSPACE_PROVIDER_ID}:${item.kind}/${slug}`;
    const fileName = existing?.fileName ?? `${item.kind}--${slug}.asset.json`;

    const existingPaths: string[] = [];
    for (const rel of info.writtenFiles) {
      const norm = normalizeRelPath(rel);
      try {
        const abs = resolveSafeWorkspacePath(this.workspaceRoot, norm);
        await fs.access(abs);
        existingPaths.push(norm);
      } catch {
        // File might not exist if dry-run or skipped
      }
    }

    const now = new Date().toISOString();
    let detail: AssetItemDetail;

    if (existingPaths.length > 0) {
      const inspected = await this.inspectPaths(existingPaths);
      detail = AssetItemDetailSchema.parse({
        id,
        providerId: LOCAL_WORKSPACE_PROVIDER_ID,
        category: item.category,
        kind: item.kind,
        name: item.name,
        ...(item.nameZh ? { nameZh: item.nameZh } : {}),
        summary: item.summary,
        ...(item.summaryZh ? { summaryZh: item.summaryZh } : {}),
        tags: Array.from(new Set([...item.tags, item.providerId])).slice(0, 32),
        styleTags: item.styleTags,
        targetStacks: item.targetStacks,
        license: item.license,
        ...(item.preview
          ? { preview: item.preview }
          : inspected.preview
            ? { preview: inspected.preview }
            : {}),
        version: item.version,
        updatedAt: now,
        recipeSummary: {
          type: "workspace_ref",
          primaryPath: inspected.paths[0],
          ...(inspected.importHint
            ? { importHint: inspected.importHint.slice(0, 512) }
            : {}),
        },
        provenance: {
          ...(item.provenance.upstreamUrl
            ? { upstreamUrl: item.provenance.upstreamUrl }
            : {}),
          adaptedByProjectOs: item.provenance.adaptedByProjectOs,
          trustTier: item.provenance.trustTier,
          origin: "external_installed",
          upstreamId: item.id,
          installedVersion: item.version,
        },
        ...(item.description ? { description: item.description } : {}),
        ...(info.adaptationBrief
          ? { adaptationBrief: info.adaptationBrief.slice(0, 4096) }
          : {}),
        peerDependencies: item.peerDependencies,
        recipe: {
          type: "workspace_ref",
          paths: inspected.paths,
          ...(inspected.importHint ? { importHint: inspected.importHint } : {}),
          exports: inspected.exportsList,
          fileHashes: inspected.fileHashes,
          mediaType: inspected.mediaType,
          pendingCommands: info.pendingCommands.slice(0, 16),
        },
      });
    } else {
      // Package / registry install without local files yet (e.g. npm_install, shadcn_registry)
      detail = AssetItemDetailSchema.parse({
        ...item,
        id,
        providerId: LOCAL_WORKSPACE_PROVIDER_ID,
        tags: Array.from(new Set([...item.tags, item.providerId])).slice(0, 32),
        updatedAt: now,
        provenance: {
          ...item.provenance,
          origin: "external_installed",
          upstreamId: item.id,
          installedVersion: item.version,
        },
        ...(info.adaptationBrief
          ? { adaptationBrief: info.adaptationBrief.slice(0, 4096) }
          : {}),
      });
    }

    await this.writeRecord(fileName, detail);
    return this.evaluateHealth(detail);
  }

  async update(req: UpdatePrivateAssetRequest): Promise<AssetItemDetail | null> {
    const records = await this.loadRecords();
    const found = records.find((r) => r.detail.id === req.id);
    if (!found) return null;

    const current = found.detail;
    let nextRecipe = current.recipe;
    let nextRecipeSummary = { ...current.recipeSummary };
    let nextPreview = current.preview;
    let nextOrigin = current.provenance.origin;

    if (req.relativePaths && req.relativePaths.length > 0) {
      if (current.recipe.type === "file_copy") {
        const files: Array<{
          path: string;
          sha256: string;
          inlineContent: string;
          encoding: "utf8";
        }> = [];
        for (const rawRel of req.relativePaths) {
          const norm = normalizeRelPath(rawRel);
          const abs = resolveSafeWorkspacePath(this.workspaceRoot, norm);
          const content = await fs.readFile(abs, "utf8");
          files.push({
            path: norm,
            sha256: sha256Hex(content),
            inlineContent: content,
            encoding: "utf8",
          });
        }
        nextRecipe = {
          type: "file_copy",
          targetHint: path.posix.dirname(files[0]!.path),
          files,
        };
        nextRecipeSummary = {
          type: "file_copy",
          primaryPath: files[0]!.path,
        };
      } else {
        const inspected = await this.inspectPaths(req.relativePaths);
        const importHint =
          req.importHint !== undefined
            ? req.importHint.trim() || undefined
            : inspected.importHint;
        nextRecipe = {
          type: "workspace_ref",
          paths: inspected.paths,
          ...(importHint ? { importHint } : {}),
          exports: inspected.exportsList,
          fileHashes: inspected.fileHashes,
          mediaType: inspected.mediaType,
          pendingCommands:
            current.recipe.type === "workspace_ref"
              ? current.recipe.pendingCommands
              : [],
        };
        nextRecipeSummary = {
          type: "workspace_ref",
          primaryPath: inspected.paths[0],
          ...(importHint ? { importHint: importHint.slice(0, 512) } : {}),
        };
        if (inspected.preview) nextPreview = inspected.preview;
        if (nextOrigin === "external_installed") {
          nextOrigin = "external_adapted";
        }
      }
    } else if (req.refreshHashes && current.recipe.type === "workspace_ref") {
      const prevRecipe = current.recipe;
      const inspected = await this.inspectPaths(prevRecipe.paths);
      const changed = inspected.paths.some(
        (p) => inspected.fileHashes[p] !== prevRecipe.fileHashes[p],
      );
      nextRecipe = {
        ...prevRecipe,
        fileHashes: inspected.fileHashes,
        exports: inspected.exportsList,
      };
      if (inspected.preview) nextPreview = inspected.preview;
      if (changed && nextOrigin === "external_installed") {
        nextOrigin = "external_adapted";
      }
    } else if (
      req.importHint !== undefined &&
      current.recipe.type === "workspace_ref"
    ) {
      const importHint = req.importHint.trim() || undefined;
      nextRecipe = {
        ...current.recipe,
        ...(importHint ? { importHint } : {}),
      };
      if (!importHint) {
        delete nextRecipe.importHint;
        delete nextRecipeSummary.importHint;
      } else {
        nextRecipeSummary.importHint = importHint.slice(0, 512);
      }
    }

    const updated: AssetItemDetail = AssetItemDetailSchema.parse({
      ...current,
      ...(req.name !== undefined ? { name: req.name } : {}),
      ...(req.nameZh !== undefined ? { nameZh: req.nameZh } : {}),
      ...(req.summary !== undefined ? { summary: req.summary } : {}),
      ...(req.category !== undefined ? { category: req.category } : {}),
      ...(req.kind !== undefined ? { kind: req.kind } : {}),
      ...(req.tags !== undefined ? { tags: req.tags } : {}),
      ...(req.adaptationBrief !== undefined
        ? { adaptationBrief: req.adaptationBrief }
        : {}),
      ...(nextPreview ? { preview: nextPreview } : {}),
      recipeSummary: nextRecipeSummary,
      provenance: {
        ...current.provenance,
        ...(nextOrigin ? { origin: nextOrigin } : {}),
      },
      recipe: nextRecipe,
      updatedAt: new Date().toISOString(),
    });

    await this.writeRecord(found.fileName, updated);
    return this.evaluateHealth(updated);
  }

  /** Removes metadata only; never deletes the user's source files. */
  async remove(itemId: string): Promise<boolean> {
    const records = await this.loadRecords();
    const found = records.find((r) => r.detail.id === itemId);
    if (!found) return false;
    await fs.rm(path.join(this.assetsDir, found.fileName), { force: true });
    return true;
  }

  /** Deterministic bounded scan of common reusable-asset directories in the repo. */
  async scanCandidates(): Promise<RepoAssetScanCandidate[]> {
    if (!this.workspaceRoot || this.workspaceRoot.startsWith("mock://")) {
      return [];
    }
    const existing = await this.loadRecords();
    const trackedPaths = new Set<string>();
    for (const r of existing) {
      if (r.detail.recipe.type === "workspace_ref") {
        for (const p of r.detail.recipe.paths) trackedPaths.add(normalizeRelPath(p));
      } else if (r.detail.recipe.type === "file_copy") {
        for (const f of r.detail.recipe.files) trackedPaths.add(normalizeRelPath(f.path));
      }
    }

    const dirsToScan: Array<{
      dir: string;
      category: AssetCategory;
      defaultKind: AssetKind;
      summaryPrefix: string;
      filter?: (fileName: string) => boolean;
      maxDepth: number;
    }> = [];

    try {
      const ds = detectRepoDesignSystemFromWorkspace(this.workspaceRoot);
      if (ds.uiComponentsDir) {
        dirsToScan.push({
          dir: normalizeRelPath(ds.uiComponentsDir),
          category: "ui_system",
          defaultKind: "ui_component",
          summaryPrefix: "UI component from",
          filter: (f) => /\.(tsx|ts|jsx|js|vue|svelte)$/iu.test(f),
          maxDepth: 2,
        });
      }
    } catch {
      // Ignore probe error
    }

    const standardDirs: typeof dirsToScan = [
      {
        dir: "src/components/ui",
        category: "ui_system",
        defaultKind: "ui_component",
        summaryPrefix: "UI component from",
        filter: (f) => /\.(tsx|ts|jsx|js|vue|svelte)$/iu.test(f),
        maxDepth: 2,
      },
      {
        dir: "components/ui",
        category: "ui_system",
        defaultKind: "ui_component",
        summaryPrefix: "UI component from",
        filter: (f) => /\.(tsx|ts|jsx|js|vue|svelte)$/iu.test(f),
        maxDepth: 2,
      },
      {
        dir: "src/components/common",
        category: "ui_system",
        defaultKind: "ui_component",
        summaryPrefix: "Shared UI component from",
        filter: (f) => /\.(tsx|ts|jsx|js|vue|svelte)$/iu.test(f),
        maxDepth: 2,
      },
      {
        dir: "src/hooks",
        category: "code_logic",
        defaultKind: "hook_util",
        summaryPrefix: "Reusable hook from",
        filter: (f) => /\.(tsx|ts|jsx|js)$/iu.test(f),
        maxDepth: 2,
      },
      {
        dir: "hooks",
        category: "code_logic",
        defaultKind: "hook_util",
        summaryPrefix: "Reusable hook from",
        filter: (f) => /\.(tsx|ts|jsx|js)$/iu.test(f),
        maxDepth: 2,
      },
      {
        dir: "src/schemas",
        category: "code_logic",
        defaultKind: "form_schema",
        summaryPrefix: "Validation schema from",
        filter: (f) => /\.(ts|js|json)$/iu.test(f),
        maxDepth: 2,
      },
      {
        dir: "src/styles",
        category: "ui_system",
        defaultKind: "design_tokens",
        summaryPrefix: "Design tokens from",
        filter: (f) => /(token|theme|palette|variables)/iu.test(f) && STYLE_EXTENSIONS.has(path.posix.extname(f).toLowerCase()),
        maxDepth: 1,
      },
      {
        dir: "styles",
        category: "ui_system",
        defaultKind: "design_tokens",
        summaryPrefix: "Design tokens from",
        filter: (f) => /(token|theme|palette|variables)/iu.test(f) && STYLE_EXTENSIONS.has(path.posix.extname(f).toLowerCase()),
        maxDepth: 1,
      },
      {
        dir: "src/assets",
        category: "visual",
        defaultKind: "icon",
        summaryPrefix: "Static asset from",
        maxDepth: 2,
      },
      {
        dir: "public/assets",
        category: "visual",
        defaultKind: "icon",
        summaryPrefix: "Public asset from",
        maxDepth: 2,
      },
    ];

    const seenDirs = new Set(dirsToScan.map((d) => d.dir));
    for (const s of standardDirs) {
      if (!seenDirs.has(s.dir)) {
        seenDirs.add(s.dir);
        dirsToScan.push(s);
      }
    }

    const candidates: RepoAssetScanCandidate[] = [];
    const seenPaths = new Set<string>();

    const walk = async (
      relDir: string,
      spec: (typeof dirsToScan)[number],
      depth: number,
    ) => {
      if (candidates.length >= MAX_SCAN_CANDIDATES || depth > spec.maxDepth) return;
      let absDir: string;
      try {
        absDir = resolveSafeWorkspacePath(this.workspaceRoot, relDir);
      } catch {
        return;
      }
      let entries;
      try {
        entries = await fs.readdir(absDir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (candidates.length >= MAX_SCAN_CANDIDATES) return;
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name)) continue;
          await walk(path.posix.join(relDir, entry.name), spec, depth + 1);
          continue;
        }
        if (!entry.isFile() || isIgnoredSourceFile(entry.name)) continue;
        if (spec.filter && !spec.filter(entry.name)) continue;

        const relPath = normalizeRelPath(path.posix.join(relDir, entry.name));
        if (seenPaths.has(relPath)) continue;
        seenPaths.add(relPath);

        const ext = path.posix.extname(entry.name).toLowerCase();
        let category = spec.category;
        let kind = spec.defaultKind;
        if (category === "visual") {
          if (ext === ".svg") kind = "icon";
          else if (BINARY_IMAGE_EXTENSIONS.has(ext)) kind = "photo";
          else if (FONT_EXTENSIONS.has(ext)) kind = "font";
          else if (AUDIO_EXTENSIONS.has(ext)) {
            category = "motion_media";
            kind = "audio_sfx";
          } else if (MODEL_3D_EXTENSIONS.has(ext)) {
            category = "motion_media";
            kind = "model_3d";
          } else if (VIDEO_EXTENSIONS.has(ext)) {
            category = "motion_media";
            kind = "stock_video";
          } else {
            continue;
          }
        }

        const mediaType = classifySingleMediaType(relPath);
        const suggestedName = humanizeFileName(relPath) || entry.name;
        const importHint = inferImportHint(relPath, [], false);
        candidates.push({
          relativePath: relPath,
          suggestedName,
          category,
          kind,
          summary: `${spec.summaryPrefix} ${relPath}`,
          tags: [kind, spec.dir.split("/").pop() ?? "repo"],
          mediaType,
          ...(importHint ? { importHint } : {}),
          alreadyTracked: trackedPaths.has(relPath),
        });
      }
    };

    for (const spec of dirsToScan) {
      await walk(spec.dir, spec, 0);
    }

    return candidates;
  }

  async healthCheck(): Promise<{ ok: boolean }> {
    return { ok: true };
  }
}
