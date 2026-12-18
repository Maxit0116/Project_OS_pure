import { generateKeyPairSync, sign } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALL_ASSET_KINDS,
  ASSET_PROVIDER_MATRIX,
  AssetDiskCache,
  AssetLibraryService,
  AssetSecurityError,
  assertAssetUrlAllowed,
  assertMirrorAllowed,
  assertSha256Matches,
  resolveSafeWorkspacePath,
  sanitizeSvg,
  sha256Hex,
  verifyAssetCatalogSignature,
} from "./index.js";
import type { AssetCatalogDocument } from "../../contracts/asset-library.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    await fs.rm(d, { recursive: true, force: true });
  }
});

describe("asset-library security", () => {
  it("strips scripts, foreignObject, event handlers, javascript: URIs, and external <use>", () => {
    const dirty = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
      <script>fetch("https://evil.test")</script>
      <foreignObject><div>xss</div></foreignObject>
      <a href="javascript:alert(2)"><path d="M0 0h10" onclick="boom()"/></a>
      <use href="https://evil.test/sprite.svg#x"/>
      <circle cx="5" cy="5" r="4"/>
    </svg>`;
    const clean = sanitizeSvg(dirty);
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/foreignObject/i);
    expect(clean).not.toMatch(/onload/i);
    expect(clean).not.toMatch(/onclick/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).not.toMatch(/evil\.test/i);
    expect(clean).toContain('<circle cx="5" cy="5" r="4"/>');
  });

  it("blocks private IPs, HTTP, and hosts outside allowlist", async () => {
    await expect(
      assertAssetUrlAllowed("http://api.iconify.design/search?query=a", [
        "api.iconify.design",
      ]),
    ).rejects.toMatchObject({ code: "INVALID_URL" });

    await expect(
      assertAssetUrlAllowed("https://127.0.0.1/secret", []),
    ).rejects.toMatchObject({ code: "PRIVATE_ADDRESS_BLOCKED" });

    await expect(
      assertAssetUrlAllowed("https://169.254.169.254/latest/meta-data", []),
    ).rejects.toBeInstanceOf(AssetSecurityError);

    await expect(
      assertAssetUrlAllowed("https://evil.example.com/a.svg", [
        "api.iconify.design",
      ]),
    ).rejects.toMatchObject({ code: "HOST_NOT_ALLOWED" });
  });

  it("verifies Ed25519 catalog signatures and rejects tampering", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64");
    const body = JSON.stringify({ schemaVersion: 1, catalogVersion: "1.0.0" });
    const sig = sign(null, Buffer.from(body, "utf8"), privateKey).toString("base64");

    expect(() =>
      verifyAssetCatalogSignature({
        bodyUtf8: body,
        signatureBase64: sig,
        publicKeySpkiBase64: spki,
      }),
    ).not.toThrow();

    expect(() =>
      verifyAssetCatalogSignature({
        bodyUtf8: `${body} `,
        signatureBase64: sig,
        publicKeySpkiBase64: spki,
      }),
    ).toThrowError(AssetSecurityError);
  });

  it("rejects bad SHA-256, mirror-forbidden licenses, and path traversal", () => {
    const hash = sha256Hex("hello");
    expect(() => assertSha256Matches("hello", hash)).not.toThrow();
    expect(() => assertSha256Matches("world", hash)).toThrowError(
      AssetSecurityError,
    );

    expect(() => assertMirrorAllowed("iconify", "oss_permissive")).not.toThrow();
    expect(() =>
      assertMirrorAllowed("unsplash", "free_api_no_redistribute"),
    ).toThrowError(AssetSecurityError);
    expect(() =>
      assertMirrorAllowed("react-bits", "source_available_restricted"),
    ).toThrowError(AssetSecurityError);

    expect(() => resolveSafeWorkspacePath("/tmp/repo", "../etc/passwd")).toThrowError(
      AssetSecurityError,
    );
    expect(() => resolveSafeWorkspacePath("/tmp/repo", "/etc/passwd")).toThrowError(
      AssetSecurityError,
    );
    expect(resolveSafeWorkspacePath("/tmp/repo", "src/a.ts")).toBe(
      path.resolve("/tmp/repo/src/a.ts"),
    );
  });
});

describe("asset-library cache & service", () => {
  it("deduplicates blobs and evicts LRU entries when exceeding maxBytes", async () => {
    const cacheDir = await makeTempDir("pos-asset-cache-");
    const cache = new AssetDiskCache(cacheDir, 12);
    await cache.put("k1", Buffer.from("aaaaaa"), { now: 1 });
    await cache.put("k2", Buffer.from("bbbbbb"), { now: 2 });
    await cache.get("k1", 10); // touch k1 so k2 becomes LRU
    await cache.put("k3", Buffer.from("cccccc"), { now: 20 });

    expect(await cache.get("k2")).toBeNull();
    expect((await cache.get("k1"))?.data.toString()).toBe("aaaaaa");
    expect((await cache.get("k3"))?.data.toString()).toBe("cccccc");
  });

  it("covers all 30 asset kinds in ASSET_PROVIDER_MATRIX and marks React Bits/Unsplash non-mirrorable", () => {
    const covered = new Set(ASSET_PROVIDER_MATRIX.flatMap((p) => p.kinds));
    for (const kind of ALL_ASSET_KINDS) {
      expect(covered.has(kind)).toBe(true);
    }
    const unsplash = ASSET_PROVIDER_MATRIX.find((p) => p.id === "unsplash");
    expect(unsplash?.mirrorAllowed).toBe(false);
    const reactBits = ASSET_PROVIDER_MATRIX.find((p) => p.id === "react-bits");
    expect(reactBits?.mirrorAllowed).toBe(false);
    expect(reactBits?.licenseTier).toBe("source_available_restricted");
  });

  it("searches bundled catalog in offline mode (incl. Chinese queries) and installs inline snippet with lockfile", async () => {
    const cacheDir = await makeTempDir("pos-cache-");
    const repoDir = await makeTempDir("pos-repo-");
    const service = new AssetLibraryService({ mode: "offline", cacheDir });

    expect(service.listPacks()).toHaveLength(6);

    const hits = await service.search({ query: "登录" });
    expect(hits.items.some((i) => i.id === "bundled:form/login-zod")).toBe(true);

    const installed = await service.install(repoDir, {
      id: "bundled:form/login-zod",
    });
    expect(installed.ok).toBe(true);
    expect(installed.writtenFiles).toEqual(["src/schemas/loginSchema.ts"]);
    expect(installed.pendingCommands).toEqual(["npm install zod"]);

    const written = await fs.readFile(
      path.join(repoDir, "src/schemas/loginSchema.ts"),
      "utf8",
    );
    expect(written).toContain("loginSchema");

    const lock = JSON.parse(
      await fs.readFile(
        path.join(repoDir, ".projectos/asset-lock.json"),
        "utf8",
      ),
    );
    expect(lock.entries["bundled:form/login-zod"]).toBeDefined();
  });

  it("captures private assets from workspace and finds them on subsequent search", async () => {
    const cacheDir = await makeTempDir("pos-cache-");
    const repoDir = await makeTempDir("pos-repo-");
    await fs.mkdir(path.join(repoDir, "src/components"), { recursive: true });
    await fs.writeFile(
      path.join(repoDir, "src/components/Badge.tsx"),
      "export function Badge() { return <span />; }\n",
      "utf8",
    );

    const service = new AssetLibraryService({ mode: "offline", cacheDir });
    const captured = await service.capturePrivateAsset(repoDir, {
      name: "Gold Badge",
      summary: "Verified pill badge component",
      category: "ui_system",
      kind: "private_snippet",
      relativePaths: ["src/components/Badge.tsx"],
      tags: ["badge", "pill"],
      targetStacks: ["react", "typescript"],
    });
    expect(captured.id).toBe("local-workspace:private_snippet/gold-badge");

    const found = await service.search({ query: "Gold Badge" }, repoDir);
    expect(found.items.some((i) => i.id === captured.id)).toBe(true);
  });

  it("lazy-fetches and sanitizes single SVG from Iconify using L2 cache", async () => {
    const cacheDir = await makeTempDir("pos-cache-");
    const resolveDns = vi.fn(async () => [{ address: "93.184.216.34" }]);
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/search?")) {
        return new Response(JSON.stringify({ icons: ["lucide:rocket"] }), {
          status: 200,
        });
      }
      if (url.endsWith("/lucide/rocket.svg")) {
        return new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" onload="evil()"><path d="M1 1"/></svg>',
          { status: 200, headers: { etag: '"v1"' } },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const service = new AssetLibraryService({
      mode: "dev",
      cacheDir,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      resolveDns,
    });

    const res = await service.search({
      query: "rocket",
      providerIds: ["iconify"],
    });
    expect(res.items[0]?.id).toBe("iconify:lucide/rocket");

    const item1 = await service.getItem("iconify:lucide/rocket");
    expect(item1?.preview?.inline).not.toContain("onload");
    expect(item1?.preview?.inline).toContain('<path d="M1 1"/>');

    // Second fetch should hit L2 disk cache (no extra SVG network call)
    const callsBefore = fetchImpl.mock.calls.length;
    await service.getItem("iconify:lucide/rocket");
    expect(fetchImpl.mock.calls.length).toBe(callsBefore);
  });

  it("verifies signed cloud CDN catalog and per-item SHA-256 in prod mode", async () => {
    const cacheDir = await makeTempDir("pos-cache-");
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64");
    const resolveDns = vi.fn(async () => [{ address: "93.184.216.34" }]);

    const itemDetail = {
      id: "cloud:button-v1",
      providerId: "projectos-cloud",
      category: "ui_system",
      kind: "ui_component",
      name: "Cloud Button",
      summary: "Adapted button",
      tags: ["button"],
      styleTags: [],
      targetStacks: ["react"],
      license: { spdx: "MIT", tier: "oss_permissive" },
      version: "1.0.0",
      recipeSummary: { type: "inline_snippet" },
      provenance: { adaptedByProjectOs: true, trustTier: "curated" },
      peerDependencies: [],
      recipe: { type: "inline_snippet", language: "tsx", code: "export const Btn = () => null;" },
    };
    const itemBody = JSON.stringify(itemDetail);
    const itemHash = sha256Hex(itemBody);

    const catalog: AssetCatalogDocument = {
      schemaVersion: 1,
      catalogVersion: "2026.12.18",
      generatedAt: "2026-12-18T00:00:00.000Z",
      providers: [],
      packs: [],
      items: [
        {
          id: "cloud:button-v1",
          providerId: "projectos-cloud",
          category: "ui_system",
          kind: "ui_component",
          name: "Cloud Button",
          summary: "Adapted button",
          tags: ["button"],
          styleTags: [],
          targetStacks: ["react"],
          license: { spdx: "MIT", tier: "oss_permissive" },
          version: "1.0.0",
          sha256: itemHash,
          recipeSummary: { type: "inline_snippet" },
          provenance: { adaptedByProjectOs: true, trustTier: "curated" },
        },
      ],
    };
    const catalogBody = JSON.stringify(catalog);
    const sig = sign(null, Buffer.from(catalogBody, "utf8"), privateKey).toString("base64");

    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/catalog.json")) {
        return new Response(catalogBody, { status: 200, headers: { etag: '"c1"' } });
      }
      if (url.endsWith("/catalog.json.sig")) {
        return new Response(sig, { status: 200 });
      }
      if (url.includes("/items/cloud%3Abutton-v1.json")) {
        return new Response(itemBody, { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const service = new AssetLibraryService({
      mode: "prod",
      cacheDir,
      cloudCdnUrl: "https://assets.projectos.dev/v1",
      cloudPublicKeySpkiBase64: spki,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      resolveDns,
    });

    const hits = await service.search({
      query: "Cloud Button",
      providerIds: ["projectos-cloud"],
    });
    expect(hits.items).toHaveLength(1);
    const detail = await service.getItem("cloud:button-v1");
    expect(detail?.recipe.type).toBe("inline_snippet");
  });

  it("appends repo-design-system adaptation brief when installing Tailwind UI asset into non-Tailwind repo", async () => {
    const cacheDir = await makeTempDir("pos-cache-");
    const repoDir = await makeTempDir("pos-repo-");
    await fs.writeFile(
      path.join(repoDir, "package.json"),
      JSON.stringify({ name: "plain-css-app", dependencies: { react: "^18.0.0" } }),
      "utf8",
    );
    const service = new AssetLibraryService({
      mode: "offline",
      cacheDir,
      includeSiteProviders: false,
    });
    const res = await service.install(repoDir, {
      id: "bundled:shadcn/button",
      dryRun: true,
    });
    expect(res.ok).toBe(true);
    expect(res.pendingCommands).toContain("npx shadcn@latest add button");
    expect(res.adaptationBrief).toContain("does not appear to use Tailwind CSS");
  });

  it("executes compact Harness tools (asset_search / asset_get / asset_install)", async () => {
    const { executeAssetHarnessTool } = await import("../harness/asset-tools.js");
    const cacheDir = await makeTempDir("pos-cache-");
    const repoDir = await makeTempDir("pos-repo-");
    const service = new AssetLibraryService({
      mode: "offline",
      cacheDir,
      includeSiteProviders: false,
    });

    const searchRes = await executeAssetHarnessTool(service, repoDir, "asset_search", {
      query: "登录",
      limit: 5,
    });
    expect(searchRes.ok).toBe(true);
    const data = searchRes.data as { items: Array<{ id: string; recipe?: unknown }> };
    expect(data.items.some((i) => i.id === "bundled:form/login-zod")).toBe(true);
    // Compact search payload never embeds heavy recipe bodies
    expect(data.items[0]?.recipe).toBeUndefined();

    const getRes = await executeAssetHarnessTool(service, repoDir, "asset_get", {
      id: "bundled:form/login-zod",
    });
    expect(getRes.ok).toBe(true);
  });

  it("skips BYOK site providers cleanly when API key is missing and maps Openverse when called", async () => {
    const { createDefaultSiteProviders } = await import("./providers/site-providers.js");
    const resolveDns = vi.fn(async () => [{ address: "93.184.216.34" }]);
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("api.openverse.org")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: "ov-1",
                title: "Minimal Desk",
                creator: "Alice",
                license: "cc0",
                thumbnail: "https://cdn.example/ov-1.jpg",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    });

    const providers = createDefaultSiteProviders({
      env: {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
      resolveDns,
    });
    const unsplash = providers.find((p) => p.descriptor.id === "unsplash")!;
    expect(
      await unsplash.search({ query: "desk", limit: 5, offset: 0, includeRemote: true }),
    ).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();

    const openverse = providers.find((p) => p.descriptor.id === "openverse")!;
    const hits = await openverse.search({
      query: "desk",
      limit: 5,
      offset: 0,
      includeRemote: true,
    });
    expect(hits[0]?.id).toBe("openverse:ov-1");
    expect(hits[0]?.license.tier).toBe("oss_permissive");
  });
});

describe("repo-scoped asset library (live workspace_ref & auto-accumulation)", () => {
  it("captures text and binary files as live workspace_ref without copying source", async () => {
    const cacheDir = await makeTempDir("pos-cache-");
    const repoDir = await makeTempDir("pos-repo-");
    await fs.mkdir(path.join(repoDir, "src/components"), { recursive: true });
    await fs.mkdir(path.join(repoDir, "src/assets"), { recursive: true });
    await fs.writeFile(
      path.join(repoDir, "src/components/Pill.tsx"),
      "export function Pill() { return <span />; }\n",
      "utf8",
    );
    // Minimal PNG header bytes (binary)
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
    await fs.writeFile(path.join(repoDir, "src/assets/logo.png"), pngBytes);
    await fs.writeFile(
      path.join(repoDir, "src/assets/star.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" onload="evil()"><path d="M0 0h5"/></svg>',
      "utf8",
    );

    const service = new AssetLibraryService({
      mode: "offline",
      cacheDir,
      includeSiteProviders: false,
    });

    const pill = await service.capturePrivateAsset(repoDir, {
      name: "Pill",
      summary: "Reusable pill tag",
      category: "ui_system",
      kind: "ui_component",
      relativePaths: ["src/components/Pill.tsx"],
      tags: ["pill"],
      targetStacks: ["react"],
    });
    expect(pill.recipe.type).toBe("workspace_ref");
    if (pill.recipe.type === "workspace_ref") {
      expect(pill.recipe.paths).toEqual(["src/components/Pill.tsx"]);
      expect(pill.recipe.exports).toContain("Pill");
      expect(pill.recipe.importHint).toContain("Pill");
      expect(pill.recipe.mediaType).toBe("code");
    }
    expect(pill.provenance.origin).toBe("self_authored");
    expect(pill.provenance.health).toBe("live");

    // Re-installing a workspace_ref must not overwrite the file
    const reuse = await service.install(repoDir, { id: pill.id });
    expect(reuse.ok).toBe(true);
    expect(reuse.writtenFiles).toEqual([]);
    expect(reuse.adaptationBrief).toContain("workspace_ref");

    const logo = await service.capturePrivateAsset(repoDir, {
      name: "Brand Logo",
      summary: "PNG logo",
      category: "visual",
      kind: "photo",
      relativePaths: ["src/assets/logo.png"],
      tags: ["logo"],
      targetStacks: [],
    });
    expect(logo.recipe.type).toBe("workspace_ref");
    if (logo.recipe.type === "workspace_ref") {
      expect(logo.recipe.mediaType).toBe("binary");
    }

    const star = await service.capturePrivateAsset(repoDir, {
      name: "Star Icon",
      summary: "Sanitized SVG",
      category: "visual",
      kind: "icon",
      relativePaths: ["src/assets/star.svg"],
      tags: ["star"],
      targetStacks: [],
    });
    expect(star.preview?.type).toBe("svg_inline");
    expect(star.preview?.inline).not.toContain("onload");
  });

  it("auto-records external installs, tracks drift to external_adapted, and handles missing/update/delete", async () => {
    const cacheDir = await makeTempDir("pos-cache-");
    const repoDir = await makeTempDir("pos-repo-");
    const service = new AssetLibraryService({
      mode: "offline",
      cacheDir,
      includeSiteProviders: false,
    });

    const installed = await service.install(repoDir, {
      id: "bundled:form/login-zod",
    });
    expect(installed.ok).toBe(true);

    // Dynamic repo pack should now be first with 1 item
    const packs = await service.listPacksForWorkspace(repoDir);
    expect(packs[0]?.id).toBe("pack:repo-local");
    expect(packs[0]?.pinnedItemIds).toHaveLength(1);

    const repoOnly = await service.search({ scope: "repo" }, repoDir);
    expect(repoOnly.items).toHaveLength(1);
    const repoItem = repoOnly.items[0]!;
    expect(repoItem.provenance.origin).toBe("external_installed");
    expect(repoItem.provenance.upstreamId).toBe("bundled:form/login-zod");
    expect(repoItem.provenance.health).toBe("live");
    expect(repoItem.recipeSummary.type).toBe("workspace_ref");

    // Modify the installed file -> modified + external_adapted
    const targetFile = path.join(repoDir, "src/schemas/loginSchema.ts");
    await fs.appendFile(targetFile, "\n// adapted for project\n", "utf8");
    const modifiedDetail = await service.getItem(repoItem.id, repoDir);
    expect(modifiedDetail?.provenance.health).toBe("modified");
    expect(modifiedDetail?.provenance.origin).toBe("external_adapted");

    // Sync hashes -> live + persisted external_adapted
    const synced = await service.updatePrivateAsset(repoDir, {
      id: repoItem.id,
      refreshHashes: true,
      name: "Project Login Schema",
    });
    expect(synced?.provenance.health).toBe("live");
    expect(synced?.provenance.origin).toBe("external_adapted");
    expect(synced?.name).toBe("Project Login Schema");

    // Delete source file -> missing
    await fs.rm(targetFile);
    const missingDetail = await service.getItem(repoItem.id, repoDir);
    expect(missingDetail?.provenance.health).toBe("missing");

    // Recreate and remove metadata only -> source file stays intact
    await fs.writeFile(targetFile, "export const x = 1;\n", "utf8");
    expect(await service.deletePrivateAsset(repoDir, repoItem.id)).toBe(true);
    expect(await fs.readFile(targetFile, "utf8")).toContain("export const x = 1;");
    expect((await service.search({ scope: "repo" }, repoDir)).items).toHaveLength(0);
  });

  it("respects scope, providerIds, limit, and repo-first ranking in search()", async () => {
    const cacheDir = await makeTempDir("pos-cache-");
    const repoDir = await makeTempDir("pos-repo-");
    await fs.mkdir(path.join(repoDir, "src/components"), { recursive: true });
    await fs.writeFile(path.join(repoDir, "src/components/A.tsx"), "export const A = 1;\n");
    await fs.writeFile(path.join(repoDir, "src/components/B.tsx"), "export const B = 2;\n");

    const service = new AssetLibraryService({
      mode: "offline",
      cacheDir,
      includeSiteProviders: false,
    });
    await service.capturePrivateAsset(repoDir, {
      name: "Login Button A",
      summary: "Custom login",
      category: "ui_system",
      kind: "ui_component",
      relativePaths: ["src/components/A.tsx"],
      tags: ["login"],
      targetStacks: [],
    });
    await service.install(repoDir, { id: "bundled:form/login-zod" });

    // Limit is strictly respected
    const limited = await service.search({ query: "login", limit: 1 }, repoDir);
    expect(limited.items).toHaveLength(1);
    expect(limited.items[0]?.provenance.origin).toBe("self_authored");

    // Ranking: self_authored (0) < external_installed (1) < external (2)
    const all = await service.search({ query: "login", limit: 10 }, repoDir);
    const firstIdx = all.items.findIndex((i) => i.provenance.origin === "self_authored");
    const secondIdx = all.items.findIndex((i) => i.provenance.origin === "external_installed");
    const extIdx = all.items.findIndex((i) => i.providerId !== "local-workspace");
    expect(firstIdx).toBe(0);
    expect(secondIdx).toBeGreaterThan(firstIdx);
    expect(extIdx).toBeGreaterThan(secondIdx);

    // Explicit providerIds excludes local-workspace when not listed
    const bundledOnly = await service.search(
      { query: "login", providerIds: ["bundled"] },
      repoDir,
    );
    expect(bundledOnly.items.every((i) => i.providerId === "bundled")).toBe(true);

    // Scope external excludes local-workspace
    const extOnly = await service.search({ query: "login", scope: "external" }, repoDir);
    expect(extOnly.items.every((i) => i.providerId !== "local-workspace")).toBe(true);

    // pack:repo-local returns only repo items
    const packOnly = await service.search({ packIds: ["pack:repo-local"] }, repoDir);
    expect(packOnly.items.every((i) => i.providerId === "local-workspace")).toBe(true);
  });

  it("scans standard repo directories and marks already-tracked assets", async () => {
    const cacheDir = await makeTempDir("pos-cache-");
    const repoDir = await makeTempDir("pos-repo-");
    await fs.mkdir(path.join(repoDir, "src/components/ui"), { recursive: true });
    await fs.mkdir(path.join(repoDir, "src/hooks"), { recursive: true });
    await fs.mkdir(path.join(repoDir, "src/styles"), { recursive: true });
    await fs.mkdir(path.join(repoDir, "src/assets"), { recursive: true });
    await fs.writeFile(path.join(repoDir, "src/components/ui/Card.tsx"), "export const Card = () => null;\n");
    await fs.writeFile(path.join(repoDir, "src/components/ui/Card.test.tsx"), "// ignored\n");
    await fs.writeFile(path.join(repoDir, "src/hooks/useToggle.ts"), "export const useToggle = () => false;\n");
    await fs.writeFile(path.join(repoDir, "src/styles/tokens.css"), ":root { --a: 1; }\n");
    await fs.writeFile(path.join(repoDir, "src/assets/icon.svg"), "<svg/>");

    const service = new AssetLibraryService({
      mode: "offline",
      cacheDir,
      includeSiteProviders: false,
    });
    await service.capturePrivateAsset(repoDir, {
      name: "Card",
      summary: "Card",
      category: "ui_system",
      kind: "ui_component",
      relativePaths: ["src/components/ui/Card.tsx"],
      tags: [],
      targetStacks: [],
    });

    const candidates = await service.scanRepoAssets(repoDir);
    const paths = candidates.map((c) => c.relativePath);
    expect(paths).toContain("src/components/ui/Card.tsx");
    expect(paths).toContain("src/hooks/useToggle.ts");
    expect(paths).toContain("src/styles/tokens.css");
    expect(paths).toContain("src/assets/icon.svg");
    expect(paths).not.toContain("src/components/ui/Card.test.tsx");
    expect(candidates.find((c) => c.relativePath === "src/components/ui/Card.tsx")?.alreadyTracked).toBe(true);
    expect(candidates.find((c) => c.relativePath === "src/hooks/useToggle.ts")?.alreadyTracked).toBe(false);
  });

  it("promotes text & binary repo assets to personal global library and installs into another repo", async () => {
    const cacheDir = await makeTempDir("pos-cache-");
    const personalAssetsDir = await makeTempDir("pos-personal-");
    const repoA = await makeTempDir("pos-repo-a-");
    const repoB = await makeTempDir("pos-repo-b-");

    await fs.mkdir(path.join(repoA, "src/components"), { recursive: true });
    await fs.mkdir(path.join(repoA, "src/assets"), { recursive: true });
    await fs.writeFile(
      path.join(repoA, "src/components/Banner.tsx"),
      "export function Banner() { return <div>Hi</div>; }\n",
      "utf8",
    );
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xde, 0xad, 0xbe, 0xef]);
    await fs.writeFile(path.join(repoA, "src/assets/mark.png"), pngBytes);

    const service = new AssetLibraryService({
      mode: "offline",
      cacheDir,
      personalAssetsDir,
      includeSiteProviders: false,
    });

    // Empty personal library should not clutter packs list
    const initialPacks = await service.listPacksForWorkspace(repoA);
    expect(initialPacks.some((p) => p.id === "pack:personal-global")).toBe(false);

    const captured = await service.capturePrivateAsset(repoA, {
      name: "Banner Kit",
      summary: "Reusable banner with PNG mark",
      category: "ui_system",
      kind: "ui_component",
      relativePaths: ["src/components/Banner.tsx", "src/assets/mark.png"],
      tags: ["banner"],
      targetStacks: ["react"],
    });

    const promoted = await service.promoteToPersonalLibrary(repoA, {
      id: captured.id,
      sourceRepoName: "alpha-app",
    });
    expect(promoted.providerId).toBe("personal-global");
    expect(promoted.provenance.sourceRepoName).toBe("alpha-app");
    expect(promoted.recipe.type).toBe("file_copy");
    if (promoted.recipe.type === "file_copy") {
      expect(promoted.recipe.files).toHaveLength(2);
      expect(promoted.recipe.files[0]?.encoding).toBe("utf8");
      expect(promoted.recipe.files[1]?.encoding).toBe("base64");
    }

    // Now pack:personal-global appears right after pack:repo-local
    const packsAfter = await service.listPacksForWorkspace(repoB);
    expect(packsAfter[0]?.id).toBe("pack:repo-local");
    expect(packsAfter[1]?.id).toBe("pack:personal-global");

    // Scope personal returns the promoted asset
    const personalHits = await service.search({ scope: "personal" }, repoB);
    expect(personalHits.items.map((i) => i.id)).toEqual([promoted.id]);

    // Install into repoB and verify exact text + binary bytes
    const installed = await service.install(repoB, { id: promoted.id });
    expect(installed.ok).toBe(true);
    expect(installed.writtenFiles).toEqual([
      "src/components/Banner.tsx",
      "src/assets/mark.png",
    ]);
    const writtenText = await fs.readFile(path.join(repoB, "src/components/Banner.tsx"), "utf8");
    const writtenPng = await fs.readFile(path.join(repoB, "src/assets/mark.png"));
    expect(writtenText).toContain("Banner");
    expect(writtenPng.equals(pngBytes)).toBe(true);

    // repoB automatically records it as a live workspace_ref in its own repo library
    const repoBHits = await service.search({ scope: "repo" }, repoB);
    expect(repoBHits.items).toHaveLength(1);
    expect(repoBHits.items[0]?.recipeSummary.type).toBe("workspace_ref");

    // Delete from personal library
    expect(await service.deletePersonalAsset(promoted.id)).toBe(true);
    const packsFinal = await service.listPacksForWorkspace(repoB);
    expect(packsFinal.some((p) => p.id === "pack:personal-global")).toBe(false);
  });
});
