/**
 * Unified multi-language registry for the coding-agent foundation (X8-D).
 *
 * Single source of truth for extensions, project markers, recommended
 * build/typecheck/test commands, and warm LSP binaries. SymbolGraph /
 * LspPool / repo-bootstrap consumers should prefer these helpers over
 * ad-hoc extension lists.
 */

import { basename, extname } from "node:path";

import type { LspLanguageId, SupportedLanguage } from "./types.js";

export interface LanguageCommandHints {
  build: string[];
  typecheck: string[];
  test: string[];
  lint: string[];
}

export interface LspBinaryCandidate {
  command: string;
  args: string[];
}

export interface LanguageRegistryEntry {
  id: SupportedLanguage;
  /** LSP pool language (JS→typescript, C→cpp). */
  lspLanguage: LspLanguageId | null;
  displayName: string;
  extensions: readonly string[];
  /** Exact filenames that strongly indicate this language's toolchain. */
  projectFiles: readonly string[];
  /** Filename suffixes (e.g. `.csproj`) that indicate the toolchain. */
  projectSuffixes: readonly string[];
  commands: LanguageCommandHints;
  lsp: readonly LspBinaryCandidate[];
}

const ENTRY_TYPESCRIPT: LanguageRegistryEntry = {
  id: "typescript",
  lspLanguage: "typescript",
  displayName: "TypeScript",
  extensions: [".ts", ".tsx", ".mts", ".cts"],
  projectFiles: ["tsconfig.json", "package.json"],
  projectSuffixes: [],
  commands: {
    build: ["npm run build"],
    typecheck: ["npx tsc --noEmit"],
    test: ["npm test"],
    lint: ["npm run lint"],
  },
  lsp: [{ command: "typescript-language-server", args: ["--stdio"] }],
};

const ENTRY_JAVASCRIPT: LanguageRegistryEntry = {
  id: "javascript",
  lspLanguage: "typescript",
  displayName: "JavaScript",
  extensions: [".js", ".jsx", ".mjs", ".cjs"],
  projectFiles: ["package.json", "jsconfig.json"],
  projectSuffixes: [],
  commands: {
    build: ["npm run build"],
    typecheck: ["npm run typecheck"],
    test: ["npm test"],
    lint: ["npm run lint"],
  },
  lsp: [{ command: "typescript-language-server", args: ["--stdio"] }],
};

const ENTRY_PYTHON: LanguageRegistryEntry = {
  id: "python",
  lspLanguage: "python",
  displayName: "Python",
  extensions: [".py"],
  projectFiles: [
    "pyproject.toml",
    "requirements.txt",
    "setup.py",
    "setup.cfg",
    "Pipfile",
  ],
  projectSuffixes: [],
  commands: {
    build: [],
    typecheck: ["pyright", "mypy"],
    test: ["pytest", "python -m pytest"],
    lint: ["ruff check ."],
  },
  lsp: [{ command: "pyright-langserver", args: ["--stdio"] }],
};

const ENTRY_GO: LanguageRegistryEntry = {
  id: "go",
  lspLanguage: "go",
  displayName: "Go",
  extensions: [".go"],
  projectFiles: ["go.mod", "go.sum"],
  projectSuffixes: [],
  commands: {
    build: ["go build ./..."],
    typecheck: ["go build ./..."],
    test: ["go test ./..."],
    lint: ["go vet ./..."],
  },
  lsp: [{ command: "gopls", args: ["serve"] }],
};

const ENTRY_RUST: LanguageRegistryEntry = {
  id: "rust",
  lspLanguage: "rust",
  displayName: "Rust",
  extensions: [".rs"],
  projectFiles: ["Cargo.toml", "Cargo.lock"],
  projectSuffixes: [],
  commands: {
    build: ["cargo build"],
    typecheck: ["cargo check"],
    test: ["cargo test"],
    lint: ["cargo clippy"],
  },
  lsp: [{ command: "rust-analyzer", args: [] }],
};

const ENTRY_JAVA: LanguageRegistryEntry = {
  id: "java",
  lspLanguage: "java",
  displayName: "Java",
  extensions: [".java"],
  projectFiles: [
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "settings.gradle",
    "settings.gradle.kts",
    "mvnw",
    "gradlew",
  ],
  projectSuffixes: [],
  commands: {
    build: ["mvn -q -DskipTests package", "./gradlew build -x test"],
    typecheck: ["javac", "mvn -q -DskipTests compile"],
    test: ["mvn test", "./gradlew test"],
    lint: [],
  },
  lsp: [{ command: "jdtls", args: ["-data", ".jdtls-workspace"] }],
};

const ENTRY_CPP: LanguageRegistryEntry = {
  id: "cpp",
  lspLanguage: "cpp",
  displayName: "C++",
  extensions: [".cpp", ".cc", ".cxx", ".hpp", ".hh", ".hxx", ".ipp"],
  projectFiles: [
    "CMakeLists.txt",
    "Makefile",
    "makefile",
    "GNUmakefile",
    "meson.build",
    "compile_commands.json",
  ],
  projectSuffixes: [],
  commands: {
    build: ["cmake --build build", "make", "g++", "clang++"],
    typecheck: ["cmake --build build", "clang++ -fsyntax-only"],
    test: ["ctest --test-dir build", "make test"],
    lint: ["clang-tidy"],
  },
  lsp: [{ command: "clangd", args: [] }],
};

const ENTRY_C: LanguageRegistryEntry = {
  id: "c",
  lspLanguage: "cpp",
  displayName: "C",
  extensions: [".c", ".h"],
  projectFiles: [
    "CMakeLists.txt",
    "Makefile",
    "makefile",
    "GNUmakefile",
    "meson.build",
    "compile_commands.json",
  ],
  projectSuffixes: [],
  commands: {
    build: ["make", "cmake --build build", "gcc", "clang"],
    typecheck: ["gcc -fsyntax-only", "clang -fsyntax-only"],
    test: ["make test", "ctest --test-dir build"],
    lint: ["clang-tidy"],
  },
  lsp: [{ command: "clangd", args: [] }],
};

const ENTRY_CSHARP: LanguageRegistryEntry = {
  id: "csharp",
  lspLanguage: "csharp",
  displayName: "C#",
  extensions: [".cs"],
  projectFiles: ["global.json", "nuget.config", "NuGet.Config"],
  projectSuffixes: [".csproj", ".sln", ".fsproj"],
  commands: {
    build: ["dotnet build"],
    typecheck: ["dotnet build --no-restore"],
    test: ["dotnet test"],
    lint: ["dotnet format --verify-no-changes"],
  },
  lsp: [
    { command: "csharp-ls", args: [] },
    { command: "omnisharp", args: ["-lsp"] },
  ],
};

const ENTRY_PHP: LanguageRegistryEntry = {
  id: "php",
  lspLanguage: "php",
  displayName: "PHP",
  extensions: [".php"],
  projectFiles: ["composer.json", "composer.lock", "phpunit.xml", "phpunit.xml.dist"],
  projectSuffixes: [],
  commands: {
    build: ["composer install"],
    typecheck: ["php -l"],
    test: ["phpunit", "composer test", "vendor/bin/phpunit"],
    lint: ["php -l"],
  },
  lsp: [
    { command: "intelephense", args: ["--stdio"] },
    { command: "phpactor", args: ["language-server"] },
  ],
};

const ENTRY_SWIFT: LanguageRegistryEntry = {
  id: "swift",
  lspLanguage: "swift",
  displayName: "Swift",
  extensions: [".swift"],
  projectFiles: ["Package.swift", "Package.resolved"],
  projectSuffixes: [".xcodeproj", ".xcworkspace"],
  commands: {
    build: ["swift build"],
    typecheck: ["swift build"],
    test: ["swift test"],
    lint: ["swiftlint"],
  },
  lsp: [{ command: "sourcekit-lsp", args: [] }],
};

/** All first-class languages (excluding `unknown`). */
export const LANGUAGE_REGISTRY: readonly LanguageRegistryEntry[] = [
  ENTRY_TYPESCRIPT,
  ENTRY_JAVASCRIPT,
  ENTRY_PYTHON,
  ENTRY_GO,
  ENTRY_RUST,
  ENTRY_JAVA,
  ENTRY_CPP,
  ENTRY_C,
  ENTRY_CSHARP,
  ENTRY_PHP,
  ENTRY_SWIFT,
] as const;

/** Languages newly added in X8-D. */
export const X8D_NEW_LANGUAGES: readonly SupportedLanguage[] = [
  "java",
  "cpp",
  "csharp",
  "c",
  "php",
  "swift",
] as const;

const BY_ID = new Map(
  LANGUAGE_REGISTRY.map((entry) => [entry.id, entry] as const),
);

const EXTENSION_TO_LANGUAGE = (() => {
  const map = new Map<string, SupportedLanguage>();
  for (const entry of LANGUAGE_REGISTRY) {
    for (const ext of entry.extensions) {
      // Prefer more specific earlier entries; C headers (`.h`) stay C unless
      // a more specific C++ header extension already claimed the path.
      if (!map.has(ext)) map.set(ext, entry.id);
    }
  }
  return map;
})();

/** Every source extension the SymbolGraph should walk. */
export const ALL_SOURCE_EXTENSIONS: ReadonlySet<string> = new Set(
  LANGUAGE_REGISTRY.flatMap((entry) => [...entry.extensions]),
);

/** Canonical warm-LSP specs derived from the registry (unique by LspLanguageId). */
export function languageServerSpecsFromRegistry(): Array<{
  language: LspLanguageId;
  command: string;
  args: string[];
  alternateCommands: LspBinaryCandidate[];
}> {
  const seen = new Set<LspLanguageId>();
  const out: Array<{
    language: LspLanguageId;
    command: string;
    args: string[];
    alternateCommands: LspBinaryCandidate[];
  }> = [];
  for (const entry of LANGUAGE_REGISTRY) {
    if (!entry.lspLanguage || seen.has(entry.lspLanguage)) continue;
    if (entry.lsp.length === 0) continue;
    seen.add(entry.lspLanguage);
    const [primary, ...rest] = entry.lsp;
    out.push({
      language: entry.lspLanguage,
      command: primary!.command,
      args: [...primary!.args],
      alternateCommands: rest.map((item) => ({
        command: item.command,
        args: [...item.args],
      })),
    });
  }
  return out;
}

export function languageRegistryEntry(
  id: SupportedLanguage,
): LanguageRegistryEntry | undefined {
  return BY_ID.get(id);
}

export function languageForExtension(ext: string): SupportedLanguage {
  const normalized = ext.startsWith(".")
    ? ext.toLowerCase()
    : `.${ext.toLowerCase()}`;
  return EXTENSION_TO_LANGUAGE.get(normalized) ?? "unknown";
}

export function languageForSourcePath(path: string): SupportedLanguage {
  return languageForExtension(extname(path));
}

export function lspLanguageForSupported(
  language: SupportedLanguage,
): LspLanguageId | null {
  if (language === "unknown") return null;
  return BY_ID.get(language)?.lspLanguage ?? null;
}

/**
 * Detect which registry languages are present given a set of workspace
 * filenames (basename or relative). Used by repo-bootstrap / tests.
 */
export function detectLanguagesFromFilenames(
  names: Iterable<string>,
): SupportedLanguage[] {
  const nameSet = new Set<string>();
  const basenames = new Set<string>();
  for (const name of names) {
    const normalized = name.replace(/\\/g, "/");
    nameSet.add(normalized);
    basenames.add(basename(normalized));
  }
  const found: SupportedLanguage[] = [];
  for (const entry of LANGUAGE_REGISTRY) {
    let hit = false;
    for (const file of entry.projectFiles) {
      if (basenames.has(file) || nameSet.has(file)) {
        hit = true;
        break;
      }
    }
    if (!hit) {
      for (const suffix of entry.projectSuffixes) {
        for (const name of basenames) {
          if (name.endsWith(suffix)) {
            hit = true;
            break;
          }
        }
        if (hit) break;
      }
    }
    if (!hit) {
      for (const name of basenames) {
        const ext = extname(name).toLowerCase();
        if (entry.extensions.includes(ext)) {
          hit = true;
          break;
        }
      }
    }
    if (hit) found.push(entry.id);
  }
  return found;
}

/** Recommended commands for a detected language + optional project markers. */
export function recommendCommandsForMarkers(input: {
  language: SupportedLanguage;
  basenames: ReadonlySet<string>;
}): LanguageCommandHints {
  const entry = BY_ID.get(input.language);
  if (!entry) {
    return { build: [], typecheck: [], test: [], lint: [] };
  }
  if (input.language === "java") {
    const hasMaven = input.basenames.has("pom.xml");
    const hasGradle =
      input.basenames.has("build.gradle") ||
      input.basenames.has("build.gradle.kts");
    const mvn = input.basenames.has("mvnw") ? "./mvnw" : "mvn";
    const gradle = input.basenames.has("gradlew") ? "./gradlew" : "gradle";
    return {
      build: [
        ...(hasMaven ? [`${mvn} -q -DskipTests package`] : []),
        ...(hasGradle ? [`${gradle} build -x test`] : []),
      ],
      typecheck: [
        ...(hasMaven ? [`${mvn} -q -DskipTests compile`] : []),
        ...(hasGradle ? [`${gradle} classes`] : []),
        "javac",
      ],
      test: [
        ...(hasMaven ? [`${mvn} test`] : []),
        ...(hasGradle ? [`${gradle} test`] : []),
      ],
      lint: [],
    };
  }
  if (input.language === "c" || input.language === "cpp") {
    const hasCmake = input.basenames.has("CMakeLists.txt");
    const hasMake =
      input.basenames.has("Makefile") ||
      input.basenames.has("makefile") ||
      input.basenames.has("GNUmakefile");
    const hasMeson = input.basenames.has("meson.build");
    return {
      build: [
        ...(hasCmake ? ["cmake --build build"] : []),
        ...(hasMake ? ["make"] : []),
        ...(hasMeson ? ["meson compile -C build"] : []),
        ...(input.language === "c" ? ["gcc", "clang"] : ["g++", "clang++"]),
      ],
      typecheck: [
        ...(hasCmake ? ["cmake --build build"] : []),
        input.language === "c" ? "clang -fsyntax-only" : "clang++ -fsyntax-only",
      ],
      test: [
        ...(hasCmake ? ["ctest --test-dir build"] : []),
        ...(hasMake ? ["make test"] : []),
      ],
      lint: ["clang-tidy"],
    };
  }
  if (input.language === "php") {
    const hasComposer = input.basenames.has("composer.json");
    return {
      build: hasComposer ? ["composer install"] : [],
      typecheck: ["php -l"],
      test: hasComposer
        ? ["composer test", "vendor/bin/phpunit", "phpunit"]
        : ["phpunit", "php -l"],
      lint: ["php -l"],
    };
  }
  return {
    build: [...entry.commands.build],
    typecheck: [...entry.commands.typecheck],
    test: [...entry.commands.test],
    lint: [...entry.commands.lint],
  };
}
