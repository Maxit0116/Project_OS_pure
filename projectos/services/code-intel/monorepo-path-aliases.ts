/**
 * Milestone X11-C — Monorepo path alias / package-root resolution.
 *
 * Resolves TypeScript `tsconfig.json`/`jsconfig.json` `paths` (+ `baseUrl`),
 * Go `go.mod` module roots, and Cargo.toml package names so non-relative
 * imports connect to workspace files when building the symbol / impact graph.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import {
  dirname,
  extname,
  join,
  relative,
  resolve,
  sep,
} from "node:path";

import { ALL_SOURCE_EXTENSIONS } from "./language-registry.js";

function normalizeRel(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\/+/u, "").replace(/^\/+/u, "");
}

export interface TsPathMapping {
  pattern: string;
  targets: string[];
  /** Absolute directory that `targets` are resolved against. */
  baseDirectory: string;
}

export interface GoModuleRoot {
  /** Absolute directory containing go.mod. */
  dir: string;
  /** Module path, e.g. `github.com/acme/demo`. */
  modulePath: string;
}

export interface CargoPackageRoot {
  /** Absolute directory containing Cargo.toml. */
  dir: string;
  /** Package name from `[package] name = "..."`. */
  packageName: string;
}

export interface MonorepoAliasIndex {
  root: string;
  tsMappings: TsPathMapping[];
  goModules: GoModuleRoot[];
  cargoPackages: CargoPackageRoot[];
}

const TS_CONFIG_NAMES = ["tsconfig.json", "jsconfig.json"] as const;
const SOURCE_TRY_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".cpp",
  ".cc",
  ".cxx",
  ".c",
  ".h",
  ".hpp",
  ".hh",
  ".hxx",
  ".cs",
  ".php",
  ".swift",
] as const;

/**
 * Walk a workspace once and collect tsconfig path maps + Go/Cargo package roots.
 * Failures are soft — missing/invalid configs simply yield empty lists.
 */
export function loadMonorepoAliasIndex(root: string): MonorepoAliasIndex {
  const absRoot = resolve(root);
  const tsMappings: TsPathMapping[] = [];
  const goModules: GoModuleRoot[] = [];
  const cargoPackages: CargoPackageRoot[] = [];
  const seenTs = new Set<string>();
  const seenGo = new Set<string>();
  const seenCargo = new Set<string>();

  const visit = (dir: string, depth: number): void => {
    if (depth > 8) return;
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }

    for (const name of TS_CONFIG_NAMES) {
      const configPath = join(dir, name);
      if (!existsSync(configPath) || seenTs.has(configPath)) continue;
      seenTs.add(configPath);
      tsMappings.push(...loadTsPathMappings(absRoot, configPath));
    }

    const goModPath = join(dir, "go.mod");
    if (existsSync(goModPath) && !seenGo.has(goModPath)) {
      seenGo.add(goModPath);
      const modulePath = readGoModulePath(goModPath);
      if (modulePath) {
        goModules.push({ dir, modulePath });
      }
    }

    const cargoPath = join(dir, "Cargo.toml");
    if (existsSync(cargoPath) && !seenCargo.has(cargoPath)) {
      seenCargo.add(cargoPath);
      const packageName = readCargoPackageName(cargoPath);
      if (packageName) {
        cargoPackages.push({ dir, packageName });
      }
    }

    for (const entry of entries) {
      if (
        entry === "node_modules" ||
        entry === ".git" ||
        entry === "dist" ||
        entry === "build" ||
        entry === "target" ||
        entry === "vendor" ||
        entry === ".projectos" ||
        entry.startsWith(".")
      ) {
        continue;
      }
      const abs = join(dir, entry);
      try {
        if (statSync(abs).isDirectory()) visit(abs, depth + 1);
      } catch {
        // ignore
      }
    }
  };

  visit(absRoot, 0);

  // Prefer longer (more specific) Go/Cargo prefixes when matching.
  goModules.sort((a, b) => b.modulePath.length - a.modulePath.length);
  cargoPackages.sort((a, b) => b.packageName.length - a.packageName.length);

  return { root: absRoot, tsMappings, goModules, cargoPackages };
}

/**
 * Resolve a non-relative import/use specifier against monorepo aliases.
 * Returns a workspace-relative path when a local file is found.
 */
export function resolveMonorepoAlias(
  index: MonorepoAliasIndex,
  specifier: string,
  fromRel?: string,
): string | undefined {
  if (!specifier || specifier.startsWith(".") || specifier.startsWith("/")) {
    return undefined;
  }

  const fromTs = resolveTsAlias(index, specifier);
  if (fromTs) return fromTs;

  const fromGo = resolveGoModuleImport(index, specifier);
  if (fromGo) return fromGo;

  const fromCargo = resolveCargoImport(index, specifier, fromRel);
  if (fromCargo) return fromCargo;

  return undefined;
}

/** Match a single `paths` pattern (`@app/*`) against a specifier. */
export function matchTsPathPattern(
  pattern: string,
  specifier: string,
): string | undefined {
  const star = pattern.indexOf("*");
  if (star < 0) return pattern === specifier ? "" : undefined;
  const prefix = pattern.slice(0, star);
  const suffix = pattern.slice(star + 1);
  if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) {
    return undefined;
  }
  return specifier.slice(prefix.length, specifier.length - suffix.length);
}

function loadTsPathMappings(
  workspaceRoot: string,
  configPath: string,
): TsPathMapping[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      stripJsonCommentsAndTrailingCommas(readFileSync(configPath, "utf8")),
    );
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object") return [];
  const config = parsed as Record<string, unknown>;
  const compilerOptions = config.compilerOptions;
  if (!compilerOptions || typeof compilerOptions !== "object") return [];
  const options = compilerOptions as Record<string, unknown>;
  const baseUrl =
    typeof options.baseUrl === "string" && options.baseUrl.length > 0
      ? options.baseUrl
      : ".";
  const baseDirectory = resolve(dirname(configPath), baseUrl);
  if (!isInsideRoot(workspaceRoot, baseDirectory)) return [];

  const out: TsPathMapping[] = [];
  if (options.paths && typeof options.paths === "object" && !Array.isArray(options.paths)) {
    for (const [pattern, value] of Object.entries(
      options.paths as Record<string, unknown>,
    )) {
      if (!Array.isArray(value) || value.length === 0) continue;
      if (value.some((entry) => typeof entry !== "string")) continue;
      // Skip multi-star patterns — keep resolution deterministic.
      if ((pattern.match(/\*/gu) ?? []).length > 1) continue;
      if (
        (value as string[]).some(
          (entry) => (entry.match(/\*/gu) ?? []).length > 1,
        )
      ) {
        continue;
      }
      out.push({
        pattern,
        targets: value as string[],
        baseDirectory,
      });
    }
  }

  // baseUrl fallback lets bare `components/Button` resolve under baseUrl.
  if (typeof options.baseUrl === "string") {
    out.push({
      pattern: "*",
      targets: ["*"],
      baseDirectory,
    });
  }

  // Longer / more specific patterns first (non-wildcard before wildcard).
  out.sort((a, b) => {
    const aWild = a.pattern.includes("*") ? 1 : 0;
    const bWild = b.pattern.includes("*") ? 1 : 0;
    if (aWild !== bWild) return aWild - bWild;
    return b.pattern.length - a.pattern.length;
  });
  return out;
}

function resolveTsAlias(
  index: MonorepoAliasIndex,
  specifier: string,
): string | undefined {
  for (const mapping of index.tsMappings) {
    const wildcard = matchTsPathPattern(mapping.pattern, specifier);
    if (wildcard === undefined) continue;
    for (const target of mapping.targets) {
      const mapped = target.includes("*")
        ? target.replace("*", wildcard)
        : target;
      const absolute = resolve(mapping.baseDirectory, mapped);
      if (!isInsideRoot(index.root, absolute)) continue;
      const hit = resolveExistingSource(index.root, absolute);
      if (hit) return hit;
    }
  }
  return undefined;
}

function resolveGoModuleImport(
  index: MonorepoAliasIndex,
  specifier: string,
): string | undefined {
  for (const mod of index.goModules) {
    if (specifier !== mod.modulePath && !specifier.startsWith(`${mod.modulePath}/`)) {
      continue;
    }
    const remainder =
      specifier === mod.modulePath
        ? ""
        : specifier.slice(mod.modulePath.length + 1);
    const packageDir = remainder
      ? join(mod.dir, ...remainder.split("/"))
      : mod.dir;
    if (!isInsideRoot(index.root, packageDir)) continue;

    // Prefer a same-named .go file, then any .go file in the package dir.
    const named = join(packageDir, `${basenameOf(remainder || ".")}.go`);
    if (remainder && existsSync(named) && statSync(named).isFile()) {
      return normalizeRel(relative(index.root, named));
    }
    try {
      const entries = readdirSync(packageDir);
      const goFile = entries
        .filter((name) => name.endsWith(".go") && !name.endsWith("_test.go"))
        .sort()[0];
      if (goFile) {
        return normalizeRel(relative(index.root, join(packageDir, goFile)));
      }
    } catch {
      // ignore
    }
  }
  return undefined;
}

function resolveCargoImport(
  index: MonorepoAliasIndex,
  specifier: string,
  fromRel?: string,
): string | undefined {
  // Specifiers look like `my_crate::module::Item` or `crate::module`.
  const parts = specifier.split("::").filter(Boolean);
  if (parts.length === 0) return undefined;

  let crateName = parts[0]!;
  let rest = parts.slice(1);
  let packageRoot: CargoPackageRoot | undefined;

  if (crateName === "crate" || crateName === "self" || crateName === "super") {
    if (!fromRel) return undefined;
    const fromAbs = join(index.root, dirname(fromRel));
    packageRoot = index.cargoPackages.find(
      (pkg) => fromAbs === pkg.dir || fromAbs.startsWith(`${pkg.dir}${sep}`),
    );
    if (crateName === "super") {
      // Drop one path segment relative to current module — approximate via parent dir file.
      rest = rest;
    }
  } else {
    packageRoot = index.cargoPackages.find((pkg) => pkg.packageName === crateName);
  }
  if (!packageRoot) return undefined;

  const modName = rest[0];
  if (!modName) {
    // Bare crate import → lib.rs / main.rs
    for (const candidate of [
      join(packageRoot.dir, "src", "lib.rs"),
      join(packageRoot.dir, "src", "main.rs"),
      join(packageRoot.dir, "lib.rs"),
    ]) {
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        return normalizeRel(relative(index.root, candidate));
      }
    }
    return undefined;
  }

  const candidates = [
    join(packageRoot.dir, "src", `${modName}.rs`),
    join(packageRoot.dir, "src", modName, "mod.rs"),
    join(packageRoot.dir, `${modName}.rs`),
    join(packageRoot.dir, modName, "mod.rs"),
  ];
  for (const candidate of candidates) {
    if (!isInsideRoot(index.root, candidate)) continue;
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return normalizeRel(relative(index.root, candidate));
    }
  }
  return undefined;
}

function resolveExistingSource(
  workspaceRoot: string,
  absoluteBase: string,
): string | undefined {
  const tried = [
    absoluteBase,
    ...SOURCE_TRY_EXTENSIONS.map((ext) => `${absoluteBase}${ext}`),
    ...SOURCE_TRY_EXTENSIONS.map((ext) => join(absoluteBase, `index${ext}`)),
    join(absoluteBase, "mod.rs"),
    join(absoluteBase, "lib.rs"),
    join(absoluteBase, "main.swift"),
  ];

  // TS ESM often imports `.js` while source is `.ts`.
  const stripped = absoluteBase.replace(/\.(js|jsx|mjs|cjs)$/u, "");
  if (stripped !== absoluteBase) {
    for (const ext of [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]) {
      tried.push(`${stripped}${ext}`);
    }
  }

  for (const abs of tried) {
    if (!isInsideRoot(workspaceRoot, abs)) continue;
    try {
      if (existsSync(abs) && statSync(abs).isFile()) {
        const ext = extname(abs).toLowerCase();
        if (!ALL_SOURCE_EXTENSIONS.has(ext) && ext !== ".json") {
          // Still accept known source tries above.
          if (!SOURCE_TRY_EXTENSIONS.includes(ext as (typeof SOURCE_TRY_EXTENSIONS)[number])) {
            continue;
          }
        }
        return normalizeRel(relative(workspaceRoot, abs));
      }
    } catch {
      // ignore
    }
  }
  return undefined;
}

function readGoModulePath(goModPath: string): string | null {
  try {
    const text = readFileSync(goModPath, "utf8");
    const match = /^module\s+(\S+)/mu.exec(text);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

function readCargoPackageName(cargoPath: string): string | null {
  try {
    const text = readFileSync(cargoPath, "utf8");
    // Minimal TOML scan — avoid pulling a parser dependency.
    let inPackage = false;
    for (const raw of text.split(/\r?\n/u)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      if (/^\[package\]/u.test(line)) {
        inPackage = true;
        continue;
      }
      if (/^\[/u.test(line)) {
        inPackage = false;
        continue;
      }
      if (!inPackage) continue;
      const match = /^name\s*=\s*"([^"]+)"/u.exec(line);
      if (match?.[1]) return match[1];
    }
    return null;
  } catch {
    return null;
  }
}

function isInsideRoot(root: string, absolute: string): boolean {
  const relRoot = resolve(root);
  const candidate = resolve(absolute);
  return candidate === relRoot || candidate.startsWith(`${relRoot}${sep}`);
}

function basenameOf(pathLike: string): string {
  const parts = pathLike.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] ?? pathLike;
}

function stripJsonCommentsAndTrailingCommas(source: string): string {
  let output = "";
  for (let index = 0; index < source.length; ) {
    const ch = source[index]!;
    if (ch === '"') {
      let end = index + 1;
      while (end < source.length) {
        if (source[end] === "\\" && end + 1 < source.length) {
          end += 2;
          continue;
        }
        if (source[end] === '"') {
          end += 1;
          break;
        }
        end += 1;
      }
      output += source.slice(index, end);
      index = end;
    } else if (ch === "/" && source[index + 1] === "/") {
      index += 2;
      while (index < source.length && source[index] !== "\n") index += 1;
    } else if (ch === "/" && source[index + 1] === "*") {
      index += 2;
      while (
        index + 1 < source.length &&
        !(source[index] === "*" && source[index + 1] === "/")
      ) {
        index += 1;
      }
      index = Math.min(source.length, index + 2);
    } else {
      output += ch;
      index += 1;
    }
  }
  return output.replace(/,\s*([}\]])/gu, "$1");
}
