/**
 * X1-B — Auto-discovered repo rules & real commands bootstrap.
 *
 * Scans common instruction / package / CI manifests and produces a compact,
 * deterministic, prompt-cache-friendly Markdown block so the coding agent
 * knows exact test/build commands and repo rules on Turn 1.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DiscoveredInstructionFile {
  path: string;
  chars: number;
  /** Truncated preview for the bootstrap block. */
  preview: string;
}

export interface DiscoveredCursorRule {
  path: string;
  chars: number;
  preview: string;
}

export interface PackageJsonBootstrap {
  path: string;
  packageManager?: string;
  workspaces?: string[] | Record<string, unknown>;
  scripts: Record<string, string>;
  relevantScripts: Record<string, string>;
}

export interface MakefileBootstrap {
  path: string;
  targets: string[];
}

export interface PyProjectBootstrap {
  path: string;
  name?: string;
  scripts: string[];
  testHints: string[];
}

export interface GoModBootstrap {
  path: string;
  module?: string;
}

export interface CargoBootstrap {
  path: string;
  name?: string;
  hasWorkspace: boolean;
}

export interface JavaBootstrap {
  path: string;
  buildSystem: "maven" | "gradle";
  wrapper?: string;
  buildCommands: string[];
  testCommands: string[];
  typecheckCommands: string[];
}

export interface CmakeBootstrap {
  path: string;
  languages: Array<"c" | "cpp">;
  buildCommands: string[];
  testCommands: string[];
  typecheckCommands: string[];
}

export interface DotnetBootstrap {
  path: string;
  kind: "csproj" | "sln";
  name?: string;
  buildCommands: string[];
  testCommands: string[];
  typecheckCommands: string[];
}

export interface ComposerBootstrap {
  path: string;
  name?: string;
  scripts: string[];
  buildCommands: string[];
  testCommands: string[];
  typecheckCommands: string[];
}

export interface SwiftPackageBootstrap {
  path: string;
  name?: string;
  buildCommands: string[];
  testCommands: string[];
  typecheckCommands: string[];
}

export interface CiWorkflowCommand {
  workflow: string;
  job?: string;
  step?: string;
  command: string;
  kind: "test" | "typecheck" | "lint" | "build" | "other";
}

export interface RepoBootstrapResult {
  workspaceRoot: string;
  instructions: DiscoveredInstructionFile[];
  cursorRules: DiscoveredCursorRule[];
  packageJson?: PackageJsonBootstrap;
  makefile?: MakefileBootstrap;
  pyproject?: PyProjectBootstrap;
  goMod?: GoModBootstrap;
  cargo?: CargoBootstrap;
  java?: JavaBootstrap;
  cmake?: CmakeBootstrap;
  dotnet?: DotnetBootstrap;
  composer?: ComposerBootstrap;
  swiftPackage?: SwiftPackageBootstrap;
  ciCommands: CiWorkflowCommand[];
  discoveredAt: string;
}

export interface FormatRepoBootstrapOptions {
  /** Soft cap in approximate tokens (chars/4). Default 600. */
  maxTokens?: number;
}

export const DEFAULT_REPO_BOOTSTRAP_MAX_TOKENS = 600;
const PREVIEW_CHARS = 320;
const MAX_CURSOR_RULES = 12;
const MAX_CI_COMMANDS = 24;
const MAX_MAKE_TARGETS = 40;
const MAX_SCRIPTS = 24;

const RELEVANT_SCRIPT_KEYS = [
  "test",
  "test:unit",
  "test:ci",
  "typecheck",
  "type-check",
  "lint",
  "lint:fix",
  "build",
  "check",
  "ci",
  "verify",
  "format",
  "format:check",
];

// ---------------------------------------------------------------------------
// Token estimate (prompt-cache friendly; matches harness convention)
// ---------------------------------------------------------------------------

export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

// ---------------------------------------------------------------------------
// IO helpers
// ---------------------------------------------------------------------------

function readTextIfExists(absolute: string): string | null {
  try {
    if (!existsSync(absolute) || !statSync(absolute).isFile()) return null;
    return readFileSync(absolute, "utf8");
  } catch {
    return null;
  }
}

function rel(root: string, absolute: string): string {
  return relative(root, absolute).split(sep).join("/");
}

function truncatePreview(text: string, max = PREVIEW_CHARS): string {
  const trimmed = text.replace(/\r\n/gu, "\n").trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function listFilesRecursive(
  dir: string,
  options: { maxDepth: number; match: (name: string) => boolean },
  depth = 0,
): string[] {
  if (depth > options.maxDepth || !existsSync(dir)) return [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of entries.sort((a, b) => a.localeCompare(b))) {
    if (name === "node_modules" || name === ".git" || name === "dist") continue;
    const absolute = join(dir, name);
    let st;
    try {
      st = statSync(absolute);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      out.push(...listFilesRecursive(absolute, options, depth + 1));
    } else if (st.isFile() && options.match(name)) {
      out.push(absolute);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

function discoverInstructions(root: string): DiscoveredInstructionFile[] {
  const names = ["AGENTS.md", "CLAUDE.md"];
  const found: DiscoveredInstructionFile[] = [];
  for (const name of names) {
    const absolute = join(root, name);
    const body = readTextIfExists(absolute);
    if (!body || !body.trim()) continue;
    found.push({
      path: name,
      chars: body.length,
      preview: truncatePreview(body),
    });
  }
  return found;
}

function discoverCursorRules(root: string): DiscoveredCursorRule[] {
  const rulesDir = join(root, ".cursor", "rules");
  if (!existsSync(rulesDir) || !statSync(rulesDir).isDirectory()) return [];
  const files = listFilesRecursive(rulesDir, {
    maxDepth: 3,
    match: (name) => /\.(md|mdc)$/iu.test(name),
  }).slice(0, MAX_CURSOR_RULES);
  return files.map((absolute) => {
    const body = readTextIfExists(absolute) ?? "";
    return {
      path: rel(root, absolute),
      chars: body.length,
      preview: truncatePreview(body, 200),
    };
  });
}

function pickRelevantScripts(
  scripts: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  const keys = Object.keys(scripts).sort((a, b) => a.localeCompare(b));
  for (const key of keys) {
    const lower = key.toLowerCase();
    const relevant =
      RELEVANT_SCRIPT_KEYS.includes(lower) ||
      /^(test|lint|typecheck|type-check|build|check|ci|verify)(:|$)/iu.test(
        key,
      );
    if (relevant) out[key] = scripts[key]!;
  }
  // Cap deterministically by key order.
  const capped: Record<string, string> = {};
  for (const key of Object.keys(out).sort((a, b) => a.localeCompare(b))) {
    if (Object.keys(capped).length >= MAX_SCRIPTS) break;
    capped[key] = out[key]!;
  }
  return capped;
}

function discoverPackageJson(root: string): PackageJsonBootstrap | undefined {
  const absolute = join(root, "package.json");
  const raw = readTextIfExists(absolute);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as {
      scripts?: Record<string, string>;
      packageManager?: string;
      workspaces?: string[] | Record<string, unknown>;
    };
    const scripts =
      parsed.scripts && typeof parsed.scripts === "object"
        ? Object.fromEntries(
            Object.entries(parsed.scripts)
              .filter((entry): entry is [string, string] => typeof entry[1] === "string")
              .sort(([a], [b]) => a.localeCompare(b)),
          )
        : {};
    const result: PackageJsonBootstrap = {
      path: "package.json",
      scripts,
      relevantScripts: pickRelevantScripts(scripts),
    };
    if (typeof parsed.packageManager === "string") {
      result.packageManager = parsed.packageManager;
    }
    if (parsed.workspaces !== undefined) {
      result.workspaces = parsed.workspaces;
    }
    return result;
  } catch {
    return {
      path: "package.json",
      scripts: {},
      relevantScripts: {},
    };
  }
}

function discoverMakefile(root: string): MakefileBootstrap | undefined {
  for (const name of ["Makefile", "makefile", "GNUmakefile"]) {
    const absolute = join(root, name);
    const body = readTextIfExists(absolute);
    if (!body) continue;
    const targets: string[] = [];
    const seen = new Set<string>();
    for (const line of body.split(/\r?\n/u)) {
      if (/^\t|^ |^\./u.test(line)) continue;
      const match = /^([A-Za-z0-9_./%-]+)\s*:/u.exec(line);
      if (!match) continue;
      const target = match[1]!;
      if (seen.has(target) || target.includes("=")) continue;
      seen.add(target);
      targets.push(target);
      if (targets.length >= MAX_MAKE_TARGETS) break;
    }
    return { path: name, targets };
  }
  return undefined;
}

function discoverPyProject(root: string): PyProjectBootstrap | undefined {
  const absolute = join(root, "pyproject.toml");
  const body = readTextIfExists(absolute);
  if (!body) return undefined;
  const nameMatch = /^\s*name\s*=\s*"([^"]+)"/mu.exec(body);
  const scripts: string[] = [];
  const scriptBlock = /\[project\.scripts\]([\s\S]*?)(?:\n\[|\n*$)/u.exec(body);
  if (scriptBlock) {
    for (const line of scriptBlock[1]!.split(/\r?\n/u)) {
      const match = /^\s*([A-Za-z0-9_-]+)\s*=/u.exec(line);
      if (match) scripts.push(match[1]!);
    }
  }
  const testHints: string[] = [];
  if (/pytest/iu.test(body)) testHints.push("pytest");
  if (/\[tool\.pytest/iu.test(body)) testHints.push("pytest (tool.pytest config)");
  if (/unittest/iu.test(body)) testHints.push("python -m unittest");
  if (/hatch/iu.test(body) && /test/iu.test(body)) testHints.push("hatch test");
  if (/poetry/iu.test(body) && /test/iu.test(body)) testHints.push("poetry run pytest");
  const result: PyProjectBootstrap = {
    path: "pyproject.toml",
    scripts: scripts.sort((a, b) => a.localeCompare(b)),
    testHints: [...new Set(testHints)],
  };
  if (nameMatch?.[1]) result.name = nameMatch[1];
  return result;
}

function discoverGoMod(root: string): GoModBootstrap | undefined {
  const absolute = join(root, "go.mod");
  const body = readTextIfExists(absolute);
  if (!body) return undefined;
  const moduleMatch = /^module\s+(\S+)/mu.exec(body);
  const result: GoModBootstrap = { path: "go.mod" };
  if (moduleMatch?.[1]) result.module = moduleMatch[1];
  return result;
}

function discoverCargo(root: string): CargoBootstrap | undefined {
  const absolute = join(root, "Cargo.toml");
  const body = readTextIfExists(absolute);
  if (!body) return undefined;
  const nameMatch = /^\s*name\s*=\s*"([^"]+)"/mu.exec(body);
  const result: CargoBootstrap = {
    path: "Cargo.toml",
    hasWorkspace: /\[workspace\]/u.test(body),
  };
  if (nameMatch?.[1]) result.name = nameMatch[1];
  return result;
}

function discoverJava(root: string): JavaBootstrap | undefined {
  const hasPom = existsSync(join(root, "pom.xml"));
  const hasGradle =
    existsSync(join(root, "build.gradle")) ||
    existsSync(join(root, "build.gradle.kts"));
  if (!hasPom && !hasGradle) return undefined;
  const hasMvnw = existsSync(join(root, "mvnw"));
  const hasGradlew = existsSync(join(root, "gradlew"));
  if (hasPom) {
    const mvn = hasMvnw ? "./mvnw" : "mvn";
    const result: JavaBootstrap = {
      path: "pom.xml",
      buildSystem: "maven",
      buildCommands: [`${mvn} -q -DskipTests package`],
      testCommands: [`${mvn} test`],
      typecheckCommands: [`${mvn} -q -DskipTests compile`, "javac"],
    };
    if (hasMvnw) result.wrapper = "./mvnw";
    return result;
  }
  const gradle = hasGradlew ? "./gradlew" : "gradle";
  const gradleFile = existsSync(join(root, "build.gradle.kts"))
    ? "build.gradle.kts"
    : "build.gradle";
  const result: JavaBootstrap = {
    path: gradleFile,
    buildSystem: "gradle",
    buildCommands: [`${gradle} build -x test`],
    testCommands: [`${gradle} test`],
    typecheckCommands: [`${gradle} classes`, "javac"],
  };
  if (hasGradlew) result.wrapper = "./gradlew";
  return result;
}

function discoverCmake(root: string): CmakeBootstrap | undefined {
  const absolute = join(root, "CMakeLists.txt");
  const body = readTextIfExists(absolute);
  const hasMeson = existsSync(join(root, "meson.build"));
  if (!body && !hasMeson) return undefined;
  const languages: Array<"c" | "cpp"> = [];
  const haystack = body ?? readTextIfExists(join(root, "meson.build")) ?? "";
  if (/\bCXX\b|\.cpp\b|\.cc\b|\.cxx\b|cplusplus/iu.test(haystack)) {
    languages.push("cpp");
  }
  if (/\bC\b|\.c\b/u.test(haystack) || languages.length === 0) {
    languages.push("c");
  }
  // Prefer cpp when both markers exist and C++ appears first-class.
  const unique = [...new Set(languages)];
  if (body) {
    return {
      path: "CMakeLists.txt",
      languages: unique,
      buildCommands: ["cmake --build build", "make"],
      testCommands: ["ctest --test-dir build", "make test"],
      typecheckCommands: [
        unique.includes("cpp") ? "clang++ -fsyntax-only" : "clang -fsyntax-only",
        "cmake --build build",
      ],
    };
  }
  return {
    path: "meson.build",
    languages: unique,
    buildCommands: ["meson compile -C build"],
    testCommands: ["meson test -C build"],
    typecheckCommands: [
      unique.includes("cpp") ? "clang++ -fsyntax-only" : "clang -fsyntax-only",
    ],
  };
}

function discoverDotnet(root: string): DotnetBootstrap | undefined {
  let entries: string[] = [];
  try {
    entries = readdirSync(root);
  } catch {
    return undefined;
  }
  const sln = entries
    .filter((name) => name.endsWith(".sln"))
    .sort((a, b) => a.localeCompare(b))[0];
  const csproj = entries
    .filter((name) => name.endsWith(".csproj"))
    .sort((a, b) => a.localeCompare(b))[0];
  const path = sln ?? csproj;
  if (!path) return undefined;
  const name = path.replace(/\.(sln|csproj)$/u, "");
  return {
    path,
    kind: sln ? "sln" : "csproj",
    name,
    buildCommands: ["dotnet build"],
    testCommands: ["dotnet test"],
    typecheckCommands: ["dotnet build --no-restore"],
  };
}

function discoverComposer(root: string): ComposerBootstrap | undefined {
  const absolute = join(root, "composer.json");
  const raw = readTextIfExists(absolute);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as {
      name?: string;
      scripts?: Record<string, string>;
    };
    const scripts = Object.keys(parsed.scripts ?? {}).sort((a, b) =>
      a.localeCompare(b),
    );
    const hasTestScript = scripts.some((name) => /^test\b/iu.test(name));
    const result: ComposerBootstrap = {
      path: "composer.json",
      scripts,
      buildCommands: ["composer install"],
      testCommands: hasTestScript
        ? ["composer test", "vendor/bin/phpunit", "phpunit"]
        : ["phpunit", "vendor/bin/phpunit"],
      typecheckCommands: ["php -l"],
    };
    if (typeof parsed.name === "string") result.name = parsed.name;
    return result;
  } catch {
    return {
      path: "composer.json",
      scripts: [],
      buildCommands: ["composer install"],
      testCommands: ["phpunit"],
      typecheckCommands: ["php -l"],
    };
  }
}

function discoverSwiftPackage(root: string): SwiftPackageBootstrap | undefined {
  const absolute = join(root, "Package.swift");
  const body = readTextIfExists(absolute);
  if (!body) return undefined;
  const nameMatch = /name:\s*"([^"]+)"/u.exec(body);
  const result: SwiftPackageBootstrap = {
    path: "Package.swift",
    buildCommands: ["swift build"],
    testCommands: ["swift test"],
    typecheckCommands: ["swift build"],
  };
  if (nameMatch?.[1]) result.name = nameMatch[1];
  return result;
}

function classifyCiCommand(command: string): CiWorkflowCommand["kind"] {
  const c = command.toLowerCase();
  if (
    /\b(typecheck|tsc|ty|mypy|pyright|javac|dotnet build|swift build|php -l|cmake --build)\b/u.test(
      c,
    )
  ) {
    return "typecheck";
  }
  if (/\b(eslint|lint|ruff|clippy|golangci-lint|clang-tidy|swiftlint)\b/u.test(c)) {
    return "lint";
  }
  if (
    /\b(vitest|jest|pytest|go test|cargo test|npm test|pnpm test|yarn test|mocha|mvn test|gradle(?:w)? test|dotnet test|phpunit|composer test|swift test|ctest|make test)\b/u.test(
      c,
    )
  ) {
    return "test";
  }
  if (/\bbuild\b/u.test(c)) return "build";
  return "other";
}

function extractRunCommandsFromYaml(yaml: string): Array<{
  job?: string;
  step?: string;
  command: string;
}> {
  const lines = yaml.replace(/\r\n/gu, "\n").split("\n");
  const out: Array<{ job?: string; step?: string; command: string }> = [];
  let currentJob: string | undefined;
  let currentStep: string | undefined;
  let inRun = false;
  let runIndent = 0;
  let runBuf: string[] = [];

  const pushCommand = (command: string): void => {
    const entry: { job?: string; step?: string; command: string } = { command };
    if (currentJob !== undefined) entry.job = currentJob;
    if (currentStep !== undefined) entry.step = currentStep;
    out.push(entry);
  };

  const flushRun = (): void => {
    if (!inRun) return;
    const command = runBuf.join("\n").trim();
    inRun = false;
    runBuf = [];
    if (command) pushCommand(command);
  };

  for (const line of lines) {
    const jobMatch = /^ {2}([A-Za-z0-9_-]+)\s*:/u.exec(line);
    if (jobMatch && !line.trimStart().startsWith("-")) {
      // Heuristic: top-level job keys under `jobs:`.
      flushRun();
      currentJob = jobMatch[1];
      currentStep = undefined;
      continue;
    }
    const stepName = /^\s*-\s*name:\s*(.+)\s*$/u.exec(line);
    if (stepName) {
      flushRun();
      currentStep = stepName[1]!.replace(/^["']|["']$/gu, "").trim();
      continue;
    }
    const runInline = /^(\s*)run:\s*(.+)\s*$/u.exec(line);
    if (runInline) {
      flushRun();
      const value = runInline[2]!;
      if (value === "|" || value === ">" || value === "|-" || value === ">-") {
        inRun = true;
        runIndent = runInline[1]!.length;
        runBuf = [];
      } else {
        pushCommand(value.replace(/^["']|["']$/gu, ""));
      }
      continue;
    }
    if (inRun) {
      const indent = /^(\s*)/u.exec(line)?.[1]?.length ?? 0;
      if (line.trim() === "" || indent > runIndent) {
        runBuf.push(line.slice(runIndent + 2) || line.trim());
        continue;
      }
      flushRun();
    }
  }
  flushRun();
  return out;
}

function discoverCiCommands(root: string): CiWorkflowCommand[] {
  const dir = join(root, ".github", "workflows");
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  let files: string[] = [];
  try {
    files = readdirSync(dir)
      .filter((name) => /\.ya?ml$/iu.test(name))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }

  const commands: CiWorkflowCommand[] = [];
  for (const file of files) {
    const body = readTextIfExists(join(dir, file));
    if (!body) continue;
    const extracted = extractRunCommandsFromYaml(body);
    for (const item of extracted) {
      const kind = classifyCiCommand(item.command);
      if (kind === "other") continue;
      const entry: CiWorkflowCommand = {
        workflow: `.github/workflows/${file}`,
        command: item.command.replace(/\s+/gu, " ").trim(),
        kind,
      };
      if (item.job !== undefined) entry.job = item.job;
      if (item.step !== undefined) entry.step = item.step;
      commands.push(entry);
      if (commands.length >= MAX_CI_COMMANDS) return commands;
    }
  }
  return commands;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Scan the workspace for instruction files, package manifests, and CI commands. */
export function discoverRepoBootstrap(
  workspaceRoot: string,
): RepoBootstrapResult {
  const root = resolve(workspaceRoot);
  const result: RepoBootstrapResult = {
    workspaceRoot: root,
    instructions: discoverInstructions(root),
    cursorRules: discoverCursorRules(root),
    ciCommands: discoverCiCommands(root),
    discoveredAt: "turn-1",
  };
  const packageJson = discoverPackageJson(root);
  if (packageJson) result.packageJson = packageJson;
  const makefile = discoverMakefile(root);
  if (makefile) result.makefile = makefile;
  const pyproject = discoverPyProject(root);
  if (pyproject) result.pyproject = pyproject;
  const goMod = discoverGoMod(root);
  if (goMod) result.goMod = goMod;
  const cargo = discoverCargo(root);
  if (cargo) result.cargo = cargo;
  const java = discoverJava(root);
  if (java) result.java = java;
  const cmake = discoverCmake(root);
  if (cmake) result.cmake = cmake;
  const dotnet = discoverDotnet(root);
  if (dotnet) result.dotnet = dotnet;
  const composer = discoverComposer(root);
  if (composer) result.composer = composer;
  const swiftPackage = discoverSwiftPackage(root);
  if (swiftPackage) result.swiftPackage = swiftPackage;
  return result;
}

function pushCapped(
  lines: string[],
  chunk: string,
  maxTokens: number,
): boolean {
  const next = [...lines, chunk].join("\n");
  if (estimateTokensFromText(next) <= maxTokens) {
    lines.push(chunk);
    return true;
  }
  return false;
}

/**
 * Format a compact, deterministic Markdown bootstrap block.
 * Caps cleanly at `maxTokens` (default ≤600).
 */
export function formatRepoBootstrapBlock(
  result: RepoBootstrapResult,
  maxTokens: number = DEFAULT_REPO_BOOTSTRAP_MAX_TOKENS,
): string {
  const cap = Math.max(64, Math.floor(maxTokens));
  const lines: string[] = [
    "## Repo bootstrap (auto-discovered)",
    "",
    "Use these exact commands and rules on Turn 1. Prefer listed scripts over rediscovery.",
  ];

  if (result.instructions.length > 0) {
    const header = ["", "### Instructions", ""];
    if (!pushCapped(lines, header.join("\n"), cap)) {
      return finalize(lines, true);
    }
    for (const file of result.instructions) {
      const chunk = [
        `- \`${file.path}\` (${file.chars} chars)`,
        "",
        "```",
        file.preview,
        "```",
      ].join("\n");
      if (!pushCapped(lines, chunk, cap)) return finalize(lines, true);
    }
  }

  if (result.cursorRules.length > 0) {
    const header = ["", "### Cursor rules", ""];
    if (!pushCapped(lines, header.join("\n"), cap)) return finalize(lines, true);
    for (const rule of result.cursorRules) {
      const chunk = `- \`${rule.path}\` — ${rule.preview.replace(/\n/gu, " ")}`;
      if (!pushCapped(lines, chunk, cap)) return finalize(lines, true);
    }
  }

  if (result.packageJson) {
    const pkg = result.packageJson;
    const scriptLines = Object.entries(pkg.relevantScripts).map(
      ([name, cmd]) => `- \`npm run ${name}\` → \`${cmd}\``,
    );
    const meta: string[] = [];
    if (pkg.packageManager) meta.push(`packageManager: \`${pkg.packageManager}\``);
    if (pkg.workspaces) {
      const ws =
        Array.isArray(pkg.workspaces)
          ? pkg.workspaces.join(", ")
          : JSON.stringify(pkg.workspaces);
      meta.push(`workspaces: ${ws}`);
    }
    const chunk = [
      "",
      "### package.json",
      "",
      ...meta.map((line) => `- ${line}`),
      ...(scriptLines.length > 0
        ? ["", "Relevant scripts:", ...scriptLines]
        : ["", "No test/lint/typecheck scripts detected."]),
    ].join("\n");
    if (!pushCapped(lines, chunk, cap)) return finalize(lines, true);
  }

  if (result.makefile && result.makefile.targets.length > 0) {
    const preferred = result.makefile.targets.filter((t) =>
      /^(test|check|lint|typecheck|build|ci|verify)/iu.test(t),
    );
    const shown = (preferred.length > 0 ? preferred : result.makefile.targets).slice(
      0,
      12,
    );
    const chunk = [
      "",
      "### Makefile",
      "",
      ...shown.map((target) => `- \`make ${target}\``),
    ].join("\n");
    if (!pushCapped(lines, chunk, cap)) return finalize(lines, true);
  }

  if (result.pyproject) {
    const hints =
      result.pyproject.testHints.length > 0
        ? result.pyproject.testHints
        : ["pytest"];
    const chunk = [
      "",
      "### Python (pyproject.toml)",
      "",
      ...(result.pyproject.name ? [`- name: \`${result.pyproject.name}\``] : []),
      ...hints.map((hint) => `- ${hint}`),
    ].join("\n");
    if (!pushCapped(lines, chunk, cap)) return finalize(lines, true);
  }

  if (result.goMod) {
    const chunk = [
      "",
      "### Go",
      "",
      ...(result.goMod.module ? [`- module: \`${result.goMod.module}\``] : []),
      "- `go test ./...`",
    ].join("\n");
    if (!pushCapped(lines, chunk, cap)) return finalize(lines, true);
  }

  if (result.cargo) {
    const chunk = [
      "",
      "### Rust (Cargo)",
      "",
      ...(result.cargo.name ? [`- package: \`${result.cargo.name}\``] : []),
      ...(result.cargo.hasWorkspace ? ["- workspace: yes"] : []),
      "- `cargo test`",
      "- `cargo clippy` (lint)",
    ].join("\n");
    if (!pushCapped(lines, chunk, cap)) return finalize(lines, true);
  }

  if (result.java) {
    const java = result.java;
    const chunk = [
      "",
      `### Java (${java.buildSystem})`,
      "",
      `- manifest: \`${java.path}\``,
      ...java.testCommands.map((cmd) => `- \`${cmd}\``),
      ...java.buildCommands.map((cmd) => `- build: \`${cmd}\``),
      ...java.typecheckCommands.map((cmd) => `- typecheck: \`${cmd}\``),
    ].join("\n");
    if (!pushCapped(lines, chunk, cap)) return finalize(lines, true);
  }

  if (result.cmake) {
    const cmake = result.cmake;
    const chunk = [
      "",
      `### C/C++ (${cmake.path})`,
      "",
      `- languages: ${cmake.languages.join(", ")}`,
      ...cmake.testCommands.map((cmd) => `- \`${cmd}\``),
      ...cmake.buildCommands.map((cmd) => `- build: \`${cmd}\``),
      ...cmake.typecheckCommands.map((cmd) => `- typecheck: \`${cmd}\``),
    ].join("\n");
    if (!pushCapped(lines, chunk, cap)) return finalize(lines, true);
  }

  if (result.dotnet) {
    const dotnet = result.dotnet;
    const chunk = [
      "",
      "### .NET (C#)",
      "",
      `- project: \`${dotnet.path}\``,
      ...dotnet.testCommands.map((cmd) => `- \`${cmd}\``),
      ...dotnet.buildCommands.map((cmd) => `- build: \`${cmd}\``),
      ...dotnet.typecheckCommands.map((cmd) => `- typecheck: \`${cmd}\``),
    ].join("\n");
    if (!pushCapped(lines, chunk, cap)) return finalize(lines, true);
  }

  if (result.composer) {
    const composer = result.composer;
    const chunk = [
      "",
      "### PHP (Composer)",
      "",
      ...(composer.name ? [`- name: \`${composer.name}\``] : []),
      ...composer.testCommands.map((cmd) => `- \`${cmd}\``),
      ...composer.typecheckCommands.map((cmd) => `- typecheck: \`${cmd}\``),
      ...composer.buildCommands.map((cmd) => `- build: \`${cmd}\``),
    ].join("\n");
    if (!pushCapped(lines, chunk, cap)) return finalize(lines, true);
  }

  if (result.swiftPackage) {
    const swift = result.swiftPackage;
    const chunk = [
      "",
      "### Swift (SwiftPM)",
      "",
      ...(swift.name ? [`- package: \`${swift.name}\``] : []),
      ...swift.testCommands.map((cmd) => `- \`${cmd}\``),
      ...swift.buildCommands.map((cmd) => `- build: \`${cmd}\``),
      ...swift.typecheckCommands.map((cmd) => `- typecheck: \`${cmd}\``),
    ].join("\n");
    if (!pushCapped(lines, chunk, cap)) return finalize(lines, true);
  }

  if (result.ciCommands.length > 0) {
    const header = ["", "### CI commands (from workflows)", ""];
    if (!pushCapped(lines, header.join("\n"), cap)) return finalize(lines, true);
    const ordered = [...result.ciCommands].sort((a, b) => {
      const kindOrder = { test: 0, typecheck: 1, lint: 2, build: 3, other: 4 };
      return (
        kindOrder[a.kind] - kindOrder[b.kind] ||
        a.workflow.localeCompare(b.workflow) ||
        a.command.localeCompare(b.command)
      );
    });
    for (const cmd of ordered) {
      const label = [cmd.kind, basename(cmd.workflow), cmd.step]
        .filter(Boolean)
        .join(" · ");
      const chunk = `- [${label}] \`${cmd.command}\``;
      if (!pushCapped(lines, chunk, cap)) return finalize(lines, true);
    }
  }

  if (
    result.instructions.length === 0 &&
    result.cursorRules.length === 0 &&
    !result.packageJson &&
    !result.makefile &&
    !result.pyproject &&
    !result.goMod &&
    !result.cargo &&
    !result.java &&
    !result.cmake &&
    !result.dotnet &&
    !result.composer &&
    !result.swiftPackage &&
    result.ciCommands.length === 0
  ) {
    lines.push("", "_No instruction files, package manifests, or CI workflows found._");
  }

  return finalize(lines, false);
}

function finalize(lines: string[], truncated: boolean): string {
  if (truncated) {
    lines.push("", "_(bootstrap truncated to token budget)_");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
