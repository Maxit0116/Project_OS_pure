/**
 * Tiny helper so offline-verify can resolve the local typescript binary
 * without importing grader internals (keeps the gate dependency-light).
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { evalsRootDir } from "./fixtures.js";

export function resolveTscBinaryForOfflineVerify(): string | null {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require.resolve("typescript/package.json");
    const bin = join(dirname(pkg), "bin", "tsc");
    if (existsSync(bin)) return bin;
  } catch {
    // fall through
  }
  const fallback = join(
    evalsRootDir(),
    "..",
    "node_modules",
    "typescript",
    "bin",
    "tsc",
  );
  return existsSync(fallback) ? fallback : null;
}
