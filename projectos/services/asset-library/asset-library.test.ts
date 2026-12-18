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
