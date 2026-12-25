#!/usr/bin/env node
import { createWriteStream, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const version = "1.6.7";
const args = process.argv.slice(2);
const macAll = args.includes("--mac-all");
const requested = args.find((arg) => arg !== "--mac-all");
const arches = macAll && process.platform === "darwin"
  ? ["arm64", "x64"]
  : [requested || process.arch];

let failed = false;
for (const arch of arches) {
  const ok = await ensureArch(arch);
  if (!ok) failed = true;
}
if (failed && macAll) {
  console.warn("[ensure-codegraph-runtime] one or more mac runtimes are absent; packaged apps will fall back when that arch has no binary");
}

async function ensureArch(arch) {
  const target = `${process.platform}-${arch}`;
  const dest = join(root, "node_modules", "@colbymchenry", `codegraph-${target}`);
  const library = join(dest, "lib", "dist", "index.js");
  if (existsSync(library)) return true;

  const urls = [
    `https://cdn.npmmirror.com/packages/%40colbymchenry/codegraph-${target}/${version}/codegraph-${target}-${version}.tgz`,
    `https://registry.npmjs.org/@colbymchenry/codegraph-${target}/-/codegraph-${target}-${version}.tgz`,
  ];
  const tmp = join(root, `.tmp-codegraph-runtime-${target}`);
  mkdirSync(tmp, { recursive: true });
  const tarball = join(tmp, `codegraph-${target}.tgz`);

  let downloaded = false;
  for (const url of urls) {
    try {
      const response = await fetch(url);
      if (!response.ok || !response.body) continue;
      await pipeline(response.body, createWriteStream(tarball));
      downloaded = true;
      break;
    } catch {
      /* try the next registry */
    }
  }
  if (!downloaded) {
    console.warn(`[ensure-codegraph-runtime] download failed for ${target}; leaving runtime absent`);
    rmSync(tmp, { recursive: true, force: true });
    return false;
  }

  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  const expected = lock.packages?.[`node_modules/@colbymchenry/codegraph-${target}`]?.integrity;
  if (typeof expected === "string" && expected.startsWith("sha512-")) {
    const digest = `sha512-${createHash("sha512").update(readFileSync(tarball)).digest("base64")}`;
    if (digest !== expected) {
      console.warn(`[ensure-codegraph-runtime] integrity mismatch for ${target}; leaving runtime absent`);
      rmSync(tmp, { recursive: true, force: true });
      return false;
    }
  }
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  execFileSync("tar", ["-xzf", tarball, "-C", dest, "--strip-components", "1"], { stdio: "inherit" });
  rmSync(tmp, { recursive: true, force: true });
  if (!existsSync(library)) {
    console.warn(`[ensure-codegraph-runtime] extract did not produce lib/dist/index.js for ${target}`);
    return false;
  }
  console.log(`[ensure-codegraph-runtime] installed ${target}`);
  return true;
}
