import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AssetAttributionFileSchema,
  AssetLockFileSchema,
  requiresAttribution,
  type AssetAttributionEntry,
  type AssetAttributionFile,
  type AssetCacheStats,
  type AssetItemDetail,
  type AssetLockEntry,
  type AssetLockFile,
} from "../../contracts/asset-library.js";
import { sha256Hex } from "./security.js";

export const DEFAULT_ASSET_CACHE_MAX_BYTES = 500 * 1024 * 1024; // 500 MB
export const DEFAULT_L1_MAX_ENTRIES = 500;

export function defaultAssetCacheDir(): string {
  return path.join(os.homedir(), ".projectos", "cache", "assets");
}

export function defaultPersonalAssetsDir(): string {
  return path.join(os.homedir(), ".projectos", "assets");
}

/** L1 in-memory LRU cache for fast search results & parsed catalog lookups. */
export class MemoryLruCache<V> {
  private readonly map = new Map<string, { value: V; expiresAt: number }>();

  constructor(private readonly maxEntries = DEFAULT_L1_MAX_ENTRIES) {}

  get(key: string, now = Date.now()): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt > 0 && hit.expiresAt <= now) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.value;
  }

  set(key: string, value: V, ttlMs = 5 * 60 * 1000, now = Date.now()): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, { value, expiresAt: ttlMs > 0 ? now + ttlMs : 0 });
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  clear(): void {
    this.map.clear();
  }
}

interface CacheIndexEntry {
  key: string;
  sha256: string;
  sizeBytes: number;
  etag?: string;
  lastAccessedAt: number;
}

interface CacheIndexFile {
  schemaVersion: 1;
  entries: Record<string, CacheIndexEntry>;
}

/**
 * L2 user-level global content-addressed disk cache (~/.projectos/cache/assets/).
 * Blobs are deduplicated by SHA-256 and evicted LRU once `maxBytes` is exceeded.
 */
export class AssetDiskCache {
  private readonly blobsDir: string;
  private readonly indexPath: string;
  private readonly maxBytes: number;

  constructor(
    private readonly cacheDir = defaultAssetCacheDir(),
    maxBytes = DEFAULT_ASSET_CACHE_MAX_BYTES,
  ) {
    this.blobsDir = path.join(cacheDir, "sha256");
    this.indexPath = path.join(cacheDir, "index.json");
    this.maxBytes = maxBytes;
  }

  private blobPath(hash: string): string {
    return path.join(this.blobsDir, hash.slice(0, 2), hash);
  }

  private async readIndex(): Promise<CacheIndexFile> {
    try {
      const raw = await fs.readFile(this.indexPath, "utf8");
      const parsed = JSON.parse(raw) as CacheIndexFile;
      if (parsed && parsed.schemaVersion === 1 && parsed.entries) {
        return parsed;
      }
    } catch {
      // ignore missing/corrupt index
    }
    return { schemaVersion: 1, entries: {} };
  }

  private async writeIndex(index: CacheIndexFile): Promise<void> {
    await fs.mkdir(this.cacheDir, { recursive: true });
    await fs.writeFile(this.indexPath, JSON.stringify(index, null, 2), "utf8");
  }

  async get(
    key: string,
    now = Date.now(),
  ): Promise<{ data: Buffer; sha256: string; etag?: string | undefined } | null> {
    const index = await this.readIndex();
    const meta = index.entries[key];
    if (!meta) return null;
    try {
      const data = await fs.readFile(this.blobPath(meta.sha256));
      meta.lastAccessedAt = now;
      await this.writeIndex(index);
      return { data, sha256: meta.sha256, etag: meta.etag };
    } catch {
      delete index.entries[key];
      await this.writeIndex(index);
      return null;
    }
  }

  async getEtag(key: string): Promise<string | undefined> {
    const index = await this.readIndex();
    return index.entries[key]?.etag;
  }

  async put(
    key: string,
    data: Buffer,
    options?: { etag?: string | undefined; now?: number | undefined },
  ): Promise<{ sha256: string; sizeBytes: number }> {
    const now = options?.now ?? Date.now();
    const hash = sha256Hex(data);
    const target = this.blobPath(hash);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, data);

    const index = await this.readIndex();
    index.entries[key] = {
      key,
      sha256: hash,
      sizeBytes: data.byteLength,
      ...(options?.etag ? { etag: options.etag } : {}),
      lastAccessedAt: now,
    };
    await this.evictIfNeeded(index);
    await this.writeIndex(index);
    return { sha256: hash, sizeBytes: data.byteLength };
  }

  private async evictIfNeeded(index: CacheIndexFile): Promise<void> {
    const ordered = Object.values(index.entries).sort(
      (a, b) => a.lastAccessedAt - b.lastAccessedAt,
    );
    let total = ordered.reduce((sum, e) => sum + e.sizeBytes, 0);
    while (total > this.maxBytes && ordered.length > 1) {
      const victim = ordered.shift();
      if (!victim) break;
      delete index.entries[victim.key];
      total -= victim.sizeBytes;
      const stillReferenced = Object.values(index.entries).some(
        (e) => e.sha256 === victim.sha256,
      );
      if (!stillReferenced) {
        await fs.rm(this.blobPath(victim.sha256), { force: true });
      }
    }
  }

  async stats(): Promise<AssetCacheStats> {
    const index = await this.readIndex();
    const entries = Object.values(index.entries);
    const uniqueHashes = new Map<string, number>();
    for (const e of entries) {
      uniqueHashes.set(e.sha256, e.sizeBytes);
    }
    let totalBytes = 0;
    for (const size of uniqueHashes.values()) totalBytes += size;
    return {
      entryCount: entries.length,
      totalBytes,
      maxBytes: this.maxBytes,
      cacheDir: this.cacheDir,
    };
  }

  async clear(): Promise<void> {
    await fs.rm(this.cacheDir, { recursive: true, force: true });
  }
}

/** L3 project-local lockfile & attribution helpers (<repo>/.projectos/). */
export function projectAssetLockPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, ".projectos", "asset-lock.json");
}

export function projectAssetAttributionPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, ".projectos", "asset-attributions.json");
}

export function projectPrivateAssetsDir(workspaceRoot: string): string {
  return path.join(workspaceRoot, ".projectos", "assets");
}

export async function readAssetLockFile(
  workspaceRoot: string,
): Promise<AssetLockFile> {
  try {
    const raw = await fs.readFile(projectAssetLockPath(workspaceRoot), "utf8");
    return AssetLockFileSchema.parse(JSON.parse(raw));
  } catch {
    return { schemaVersion: 1, entries: {} };
  }
}

export async function upsertAssetLockEntry(
  workspaceRoot: string,
  entry: AssetLockEntry,
): Promise<AssetLockFile> {
  const lock = await readAssetLockFile(workspaceRoot);
  lock.entries[entry.id] = entry;
  const filePath = projectAssetLockPath(workspaceRoot);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(lock, null, 2)}\n`, "utf8");
  return lock;
}

export async function readAssetAttributionFile(
  workspaceRoot: string,
): Promise<AssetAttributionFile> {
  try {
    const raw = await fs.readFile(
      projectAssetAttributionPath(workspaceRoot),
      "utf8",
    );
    return AssetAttributionFileSchema.parse(JSON.parse(raw));
  } catch {
    return { schemaVersion: 1, entries: {} };
  }
}

export async function recordAssetAttributionIfNeeded(
  workspaceRoot: string,
  item: AssetItemDetail,
  nowIso = new Date().toISOString(),
): Promise<boolean> {
  if (!requiresAttribution(item.license.tier) && !item.license.attributionText) {
    return false;
  }
  const file = await readAssetAttributionFile(workspaceRoot);
  const entry: AssetAttributionEntry = {
    id: item.id,
    name: item.name,
    providerId: item.providerId,
    spdx: item.license.spdx,
    tier: item.license.tier,
    attributionText:
      item.license.attributionText ??
      `${item.name} via ${item.providerId} (${item.license.spdx})`,
    ...(item.provenance.upstreamUrl
      ? { upstreamUrl: item.provenance.upstreamUrl }
      : {}),
    addedAt: nowIso,
  };
  file.entries[item.id] = entry;
  const filePath = projectAssetAttributionPath(workspaceRoot);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  return true;
}

export function renderCreditsMarkdown(file: AssetAttributionFile): string {
  const entries = Object.values(file.entries).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  if (entries.length === 0) {
    return "# Third-Party Asset Credits\n\nNo attributed assets recorded yet.\n";
  }
  const lines = [
    "# Third-Party Asset Credits",
    "",
    "This file is generated from `.projectos/asset-attributions.json`.",
    "",
    "| Asset | Source | License | Attribution |",
    "| --- | --- | --- | --- |",
  ];
  for (const e of entries) {
    const link = e.upstreamUrl ? `[${e.name}](${e.upstreamUrl})` : e.name;
    lines.push(
      `| ${link} | ${e.providerId} | ${e.spdx} | ${e.attributionText.replace(/\|/g, "\\|")} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}
