#!/usr/bin/env node
/**
 * Build & Ed25519-sign a static Asset Library catalog for Cloud CDN (R2/S3).
 *
 * Usage:
 *   node services/asset-library/scripts/build-cloud-catalog.mjs \
 *     --input ./path/to/items.json \
 *     --out ./dist-asset-cdn/v1 \
 *     --private-key ./catalog.key.pem \
 *     --version 2026.12.18
 *
 * Notes:
 *   - Enforces the license mirror gate: rejects `free_api_no_redistribute` and
 *     `source_available_restricted` unless `--allow-index-only` is passed.
 *   - Emits `catalog.json`, `catalog.json.sig`, and per-item `items/<id>.json`
 *     with SHA-256 digests so clients fetch only the single template they need.
 */
import { createHash, createPrivateKey, sign } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const MIRRORABLE_TIERS = new Set(["oss_permissive", "oss_attribution"]);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        out[key] = true;
      } else {
        out[key] = next;
        i += 1;
      }
    }
  }
  return out;
}

function sha256(str) {
  return createHash("sha256").update(str, "utf8").digest("hex");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const inputPath = args.input;
  const outDir = args.out || "./dist-asset-cdn/v1";
  const keyPath = args["private-key"];
  const catalogVersion = args.version || new Date().toISOString().slice(0, 10);
  const allowIndexOnly = Boolean(args["allow-index-only"]);

  if (!inputPath) {
    console.error("Missing required --input <items.json>");
    process.exit(1);
  }

  const raw = JSON.parse(await readFile(inputPath, "utf8"));
  const items = Array.isArray(raw) ? raw : raw.items ?? [];
  const packs = Array.isArray(raw.packs) ? raw.packs : [];
  const providers = Array.isArray(raw.providers) ? raw.providers : [];

  const itemsDir = path.join(outDir, "items");
  await mkdir(itemsDir, { recursive: true });

  const indexEntries = [];
  for (const item of items) {
    const tier = item?.license?.tier;
    if (!MIRRORABLE_TIERS.has(tier) && !allowIndexOnly) {
      throw new Error(
        `Refusing to mirror item "${item.id}" with license tier "${tier}". Pass --allow-index-only to include metadata without payload.`,
      );
    }

    const {
      description: _d,
      adaptationBrief: _a,
      recipe: _r,
      peerDependencies: _p,
      payloadUrl: _u,
      ...entry
    } = item;

    if (MIRRORABLE_TIERS.has(tier)) {
      const itemJson = JSON.stringify(item);
      entry.sha256 = sha256(itemJson);
      await writeFile(
        path.join(itemsDir, `${encodeURIComponent(item.id)}.json`),
        itemJson,
        "utf8",
      );
    }
    indexEntries.push(entry);
  }

  const catalogDoc = {
    schemaVersion: 1,
    catalogVersion,
    generatedAt: new Date().toISOString(),
    providers,
    packs,
    items: indexEntries,
  };
  const catalogBody = JSON.stringify(catalogDoc, null, 2);
  await writeFile(path.join(outDir, "catalog.json"), catalogBody, "utf8");

  if (keyPath) {
    const pem = await readFile(keyPath, "utf8");
    const privateKey = createPrivateKey(pem);
    const sig = sign(null, Buffer.from(catalogBody, "utf8"), privateKey).toString(
      "base64",
    );
    await writeFile(path.join(outDir, "catalog.json.sig"), `${sig}\n`, "utf8");
    console.log(`Signed catalog.json -> catalog.json.sig`);
  } else {
    console.warn("No --private-key provided; emitted unsigned catalog.json");
  }

  console.log(
    `Built cloud asset catalog v${catalogVersion}: ${indexEntries.length} items, ${packs.length} packs -> ${outDir}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
