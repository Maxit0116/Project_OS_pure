/**
 * X8-D: read-only language toolchain / package-manager cache discovery.
 *
 * Kept separate from `sandbox-toolchain.ts` so real-repo-replay's
 * `sandbox-bind` expected overlay can still restore the V8-1 Node toolchain
 * file without wiping multi-language cache allowlists.
 */

import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Home-relative toolchain / package-manager cache directories that must stay
 * readable inside sandboxes (RO) without widening workspace write lockdown.
 */
export const TOOLCHAIN_CACHE_HOME_SUFFIXES = [
  ".m2",
  ".gradle",
  ".nuget",
  ".dotnet",
  ".cache/composer",
  ".composer",
  ".swiftpm",
  ".sdkman",
  ".jdks",
  ".jenv",
  ".cargo",
  ".rustup",
  ".cache/clangd",
  ".cache/ccache",
  ".ccache",
  "Library/Caches/Homebrew",
  "Library/Developer/Toolchains",
  "Library/Java/JavaVirtualMachines",
] as const;

/** Extra system SDK roots commonly used by JDK / .NET / Swift / PHP. */
export const LANGUAGE_TOOLCHAIN_SYSTEM_ROOTS = [
  "/usr/lib/jvm",
  "/usr/local",
  "/usr/share",
  "/usr/share/dotnet",
  "/usr/share/swift",
  "/opt/dotnet",
  "/opt/homebrew/opt/openjdk",
  "/opt/homebrew/opt/php",
  "/Library/Developer",
  "/Library/Developer/CommandLineTools",
  "/Applications/Xcode.app/Contents/Developer",
] as const;

function isExistingDirectory(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Discover existing home/system toolchain cache directories for read-only
 * sandbox allowlisting. Never marks them writable.
 */
export function discoverToolchainCacheRoots(input: {
  homeDir: string;
  extraRoots?: readonly string[];
}): string[] {
  const home = resolve(input.homeDir);
  const candidates: string[] = [];
  for (const suffix of TOOLCHAIN_CACHE_HOME_SUFFIXES) {
    candidates.push(join(home, ...suffix.split("/")));
  }
  for (const root of LANGUAGE_TOOLCHAIN_SYSTEM_ROOTS) {
    candidates.push(root);
  }
  for (const root of input.extraRoots ?? []) {
    if (root?.trim()) candidates.push(resolve(root.trim()));
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const candidate of candidates) {
    const absolute = resolve(candidate);
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    if (!isExistingDirectory(absolute)) continue;
    out.push(absolute);
  }
  return out;
}
