/**
 * X11-A — Dynamic Task-Scoped Prompt & Tool Guidance Pruning (#5).
 *
 * Classifies the active task domain ONCE at run start from workspace signals
 * + the user prompt, then statically prunes verbose domain guidance so the
 * frozen system/tool prefix stays 100% byte-identical for every turn
 * (`cachePrefixStable = 100%`).
 *
 * Domains: `web-ui` | `backend-ts` | `polyglot-compiled` | `generic`.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { ModelToolDefinition } from "../../contracts/model-gateway.js";

export const TASK_PROMPT_DOMAINS = [
  "web-ui",
  "backend-ts",
  "polyglot-compiled",
  "generic",
] as const;

export type TaskPromptDomain = (typeof TASK_PROMPT_DOMAINS)[number];

export type DomainGuidanceSectionId =
  | "browser-playwright-dom"
  | "http-sse-runtime-probe"
  | "polyglot-makefile-compiled"
  | "python-go-stubs"
  | "typescript-cli-backend";

export interface DomainGuidanceSection {
  id: DomainGuidanceSectionId;
  /** Domains that retain this section. Empty = keep for every domain. */
  domains: readonly TaskPromptDomain[] | "all";
  text: string;
}

/**
 * Static, cache-prefix-safe guidance catalog. Sections are immutable string
 * literals (no timestamps / run ids) so pruned prefixes stay byte-stable.
 */
export const DOMAIN_GUIDANCE_SECTIONS: readonly DomainGuidanceSection[] = [
  {
    id: "browser-playwright-dom",
    domains: ["web-ui", "generic"],
    text:
      "## Browser / Playwright / DOM guidance\n" +
      "Prefer Playwright MCP (or Chrome DevTools MCP) for UI journeys against " +
      "the preview URL. Assert via accessibility snapshots / DOM selectors; " +
      "capture console.error + pageerror; never spin on open pages — close " +
      "contexts after JOURNEY_PASSED / JOURNEY_FAILED. Skip browser tooling " +
      "on pure CLI/backend tasks.",
  },
  {
    id: "http-sse-runtime-probe",
    domains: ["web-ui", "backend-ts", "generic"],
    text:
      "## HTTP / SSE runtime probe\n" +
      "After the final edit, run one bounded probe for HTTP+SSE with " +
      "AbortController / res.text() drain + SIGTERM; stop once official " +
      "tests pass. Do not leave foreground servers hanging.",
  },
  {
    id: "polyglot-makefile-compiled",
    domains: ["polyglot-compiled", "generic"],
    text:
      "## Polyglot compiled / Makefile guidance\n" +
      "When C/C++/Java/Rust/Go build manifests are present, prefer listed " +
      "Makefile / Cargo / go / Maven / Gradle targets (`make test`, " +
      "`cargo test`, `go test ./...`, `mvn test`) over rediscovery. Keep " +
      "native build caches out of source edits. Skip these notes on pure " +
      "TypeScript/Node tasks.",
  },
  {
    id: "python-go-stubs",
    domains: ["polyglot-compiled", "generic"],
    text:
      "## Python / Go stub notes\n" +
      "On import/attribute errors, consult local `.pyi` stubs or `go doc` " +
      "signatures before rewriting call sites. Prefer bounded signature " +
      "snippets over dumping entire declaration files.",
  },
  {
    id: "typescript-cli-backend",
    domains: ["backend-ts", "web-ui", "generic"],
    text:
      "## TypeScript / Node backend guidance\n" +
      "Trust inline [TS Diagnostics] on edit_file/write_file. Prefer " +
      "package.json scripts (`npm test`, `npm run typecheck`) and " +
      "tsconfig-aware edits. Batch parallel read_file/glob/grep; verify " +
      "once via bash.",
  },
] as const;

/** Optional tool-description appendices pruned by domain (cache-prefix safe). */
export interface DomainToolGuidanceAppendix {
  toolName: string;
  id: string;
  domains: readonly TaskPromptDomain[] | "all";
  text: string;
}

export const DOMAIN_TOOL_GUIDANCE_APPENDICES: readonly DomainToolGuidanceAppendix[] =
  [
    {
      toolName: "bash",
      id: "bash-playwright-ui",
      domains: ["web-ui", "generic"],
      text:
        " For UI tasks: launch Playwright/browser smoke only when the task " +
        "mentions DOM/preview; close browsers before finishing.",
    },
    {
      toolName: "bash",
      id: "bash-polyglot-make",
      domains: ["polyglot-compiled", "generic"],
      text:
        " For C/C++/Java/Rust/Go: prefer Makefile/Cargo/go/Maven targets " +
        "over ad-hoc compiler flags.",
    },
    {
      toolName: "bash",
      id: "bash-ts-backend",
      domains: ["backend-ts", "web-ui", "generic"],
      text:
        " For TS/Node: prefer npm/pnpm scripts and vitest/tsc over raw node " +
        "one-offs when scripts exist.",
    },
    {
      toolName: "grep",
      id: "grep-dom-selectors",
      domains: ["web-ui", "generic"],
      text:
        " On UI tasks, search for data-testid / role= / CSS selectors before " +
        "rewriting components.",
    },
    {
      toolName: "glob",
      id: "glob-polyglot-sources",
      domains: ["polyglot-compiled", "generic"],
      text:
        " On polyglot tasks, include **/*.{c,cc,cpp,h,hpp,java,go,rs} when " +
        "locating build entrypoints.",
    },
  ] as const;

export interface WorkspaceDomainSignals {
  hasPackageJson: boolean;
  hasTsconfig: boolean;
  hasTsSources: boolean;
  hasTsxOrJsx: boolean;
  hasViteOrNextOrWebpack: boolean;
  hasPlaywrightOrBrowserDeps: boolean;
  hasReactOrVueOrSvelte: boolean;
  hasMakefile: boolean;
  hasCargoToml: boolean;
  hasGoMod: boolean;
  hasPyprojectOrSetupPy: boolean;
  hasJavaBuild: boolean;
  hasCOrCppSources: boolean;
  packageScriptHints: string[];
  promptHints: string[];
}

export interface TaskDomainClassification {
  domain: TaskPromptDomain;
  signals: WorkspaceDomainSignals;
  reasons: string[];
}

export interface PromptDomainPruneResult {
  domain: TaskPromptDomain;
  /** System prompt after appending pruned guidance. */
  systemPrompt: string;
  /** Unpruned system prompt (base + full catalog) for telemetry. */
  fullSystemPrompt: string;
  /** Sections retained. */
  keptSectionIds: DomainGuidanceSectionId[];
  /** Sections omitted. */
  omittedSectionIds: DomainGuidanceSectionId[];
  /** Characters saved vs the full unpruned catalog (system + tool appendices). */
  prunedPromptCharsSaved: number;
  /** Optional pruned model tools (descriptions only; schemas unchanged). */
  tools?: ModelToolDefinition[];
  classification: TaskDomainClassification;
}

const WEB_UI_PROMPT_RE =
  /\b(playwright|puppeteer|cypress|browser\s*test|dom\s*assert|frontend|front-end|react|vue|svelte|next\.?js|vite|tsx|jsx|accessibility\s*snapshot|screenshot|ui\s*(?:journey|component|page|test)|preview\s*url|chrome\s*devtools)\b/iu;
const POLYGLOT_PROMPT_RE =
  /\b(makefile|c\+\+|cpp|clang|gcc|cmake|rust|cargo|golang|go\s+mod|java|maven|gradle|jni|ffi|pyproject|pytest)\b/iu;
const BACKEND_TS_PROMPT_RE =
  /\b(typescript|node\.?js|backend|express|fastify|vitest|tsconfig|npm\s+test|cli|server\.mjs|sse|ndjson)\b/iu;

function safeReadJson(path: string): Record<string, unknown> | null {
  try {
    const raw = readFileSync(path, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore
  }
  return null;
}

function listShallowNames(root: string): string[] {
  try {
    return readdirSync(root);
  } catch {
    return [];
  }
}

function hasExtensionUnder(
  root: string,
  exts: readonly string[],
  maxFiles = 80,
): boolean {
  const stack = [root];
  let seen = 0;
  const skip = new Set([
    "node_modules",
    ".git",
    "dist",
    "build",
    ".next",
    "coverage",
    ".turbo",
    ".cache",
  ]);
  while (stack.length > 0 && seen < maxFiles) {
    const dir = stack.pop()!;
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (skip.has(name)) continue;
      const abs = join(dir, name);
      let st;
      try {
        st = statSync(abs);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        stack.push(abs);
        continue;
      }
      seen += 1;
      const lower = name.toLowerCase();
      if (exts.some((ext) => lower.endsWith(ext))) return true;
      if (seen >= maxFiles) break;
    }
  }
  return false;
}

/**
 * Deterministic workspace + prompt signal scan (no LLM, no clocks).
 */
export function collectWorkspaceDomainSignals(input: {
  workspaceRoot: string;
  userPrompt: string;
}): WorkspaceDomainSignals {
  const root = input.workspaceRoot;
  const names = listShallowNames(root);
  const lowerNames = new Set(names.map((n) => n.toLowerCase()));

  const hasPackageJson = lowerNames.has("package.json");
  const hasTsconfig =
    lowerNames.has("tsconfig.json") ||
    names.some((n) => /^tsconfig\..+\.json$/iu.test(n));
  const hasMakefile =
    lowerNames.has("makefile") || lowerNames.has("gnumakefile");
  const hasCargoToml = lowerNames.has("cargo.toml");
  const hasGoMod = lowerNames.has("go.mod");
  const hasPyprojectOrSetupPy =
    lowerNames.has("pyproject.toml") || lowerNames.has("setup.py");
  const hasJavaBuild =
    lowerNames.has("pom.xml") ||
    lowerNames.has("build.gradle") ||
    lowerNames.has("build.gradle.kts");

  const pkg = hasPackageJson
    ? safeReadJson(join(root, "package.json"))
    : null;
  const deps: Record<string, unknown> = {
    ...(typeof pkg?.dependencies === "object" && pkg?.dependencies
      ? (pkg.dependencies as Record<string, unknown>)
      : {}),
    ...(typeof pkg?.devDependencies === "object" && pkg?.devDependencies
      ? (pkg.devDependencies as Record<string, unknown>)
      : {}),
    ...(typeof pkg?.peerDependencies === "object" && pkg?.peerDependencies
      ? (pkg.peerDependencies as Record<string, unknown>)
      : {}),
  };
  const depNames = Object.keys(deps).map((d) => d.toLowerCase());
  const hasPlaywrightOrBrowserDeps = depNames.some(
    (d) =>
      d.includes("playwright") ||
      d.includes("puppeteer") ||
      d === "jsdom" ||
      d.includes("cypress") ||
      d.includes("@testing-library/"),
  );
  const hasReactOrVueOrSvelte = depNames.some(
    (d) =>
      d === "react" ||
      d === "react-dom" ||
      d === "vue" ||
      d === "svelte" ||
      d === "next" ||
      d === "@angular/core",
  );

  const scripts =
    pkg && typeof pkg.scripts === "object" && pkg.scripts
      ? Object.keys(pkg.scripts as Record<string, unknown>)
      : [];
  const packageScriptHints = scripts.filter((s) =>
    /test|lint|typecheck|build|dev|start|e2e|playwright/iu.test(s),
  );

  const hasViteOrNextOrWebpack =
    names.some((n) =>
      /^(vite|next|webpack|playwright)\.config\./iu.test(n),
    ) ||
    depNames.some(
      (d) =>
        d === "vite" ||
        d === "next" ||
        d.startsWith("webpack") ||
        d.includes("playwright"),
    );

  const hasTsxOrJsx =
    hasExtensionUnder(root, [".tsx", ".jsx"]) ||
    names.some((n) => /\.(tsx|jsx)$/iu.test(n));
  const hasTsSources =
    hasTsconfig ||
    hasExtensionUnder(root, [".ts", ".mts", ".cts"]) ||
    names.some((n) => /\.(ts|mts|cts)$/iu.test(n));
  const hasCOrCppSources = hasExtensionUnder(root, [
    ".c",
    ".cc",
    ".cpp",
    ".cxx",
    ".h",
    ".hpp",
  ]);

  const prompt = input.userPrompt ?? "";
  const promptHints: string[] = [];
  if (WEB_UI_PROMPT_RE.test(prompt)) promptHints.push("web-ui-prompt");
  if (POLYGLOT_PROMPT_RE.test(prompt)) promptHints.push("polyglot-prompt");
  if (BACKEND_TS_PROMPT_RE.test(prompt)) promptHints.push("backend-ts-prompt");

  return {
    hasPackageJson,
    hasTsconfig,
    hasTsSources,
    hasTsxOrJsx,
    hasViteOrNextOrWebpack,
    hasPlaywrightOrBrowserDeps,
    hasReactOrVueOrSvelte,
    hasMakefile,
    hasCargoToml,
    hasGoMod,
    hasPyprojectOrSetupPy,
    hasJavaBuild,
    hasCOrCppSources,
    packageScriptHints,
    promptHints,
  };
}

function sectionApplies(
  section: { domains: readonly TaskPromptDomain[] | "all" },
  domain: TaskPromptDomain,
): boolean {
  if (section.domains === "all") return true;
  return section.domains.includes(domain);
}

/**
 * Deterministic task-domain classifier. Prefer strong web-ui / polyglot
 * signals; fall back to backend-ts for TS/Node workspaces; else generic.
 */
export function classifyTaskDomain(input: {
  workspaceRoot: string;
  userPrompt: string;
  signals?: WorkspaceDomainSignals;
}): TaskDomainClassification {
  const signals =
    input.signals ??
    collectWorkspaceDomainSignals({
      workspaceRoot: input.workspaceRoot,
      userPrompt: input.userPrompt,
    });
  const reasons: string[] = [];

  const webScore =
    (signals.hasPlaywrightOrBrowserDeps ? 3 : 0) +
    (signals.hasReactOrVueOrSvelte ? 3 : 0) +
    (signals.hasTsxOrJsx ? 2 : 0) +
    (signals.hasViteOrNextOrWebpack ? 2 : 0) +
    (signals.promptHints.includes("web-ui-prompt") ? 3 : 0) +
    (signals.packageScriptHints.some((s) => /e2e|playwright|dev/iu.test(s))
      ? 1
      : 0);

  const polyglotScore =
    (signals.hasMakefile ? 2 : 0) +
    (signals.hasCargoToml ? 3 : 0) +
    (signals.hasGoMod ? 3 : 0) +
    (signals.hasJavaBuild ? 3 : 0) +
    (signals.hasCOrCppSources ? 3 : 0) +
    (signals.hasPyprojectOrSetupPy ? 2 : 0) +
    (signals.promptHints.includes("polyglot-prompt") ? 3 : 0);

  const tsScore =
    (signals.hasPackageJson ? 2 : 0) +
    (signals.hasTsconfig ? 3 : 0) +
    (signals.hasTsSources ? 2 : 0) +
    (signals.promptHints.includes("backend-ts-prompt") ? 2 : 0) +
    (signals.packageScriptHints.some((s) => /test|typecheck|lint/iu.test(s))
      ? 1
      : 0);

  const hasStrongWebWorkspace =
    signals.hasPlaywrightOrBrowserDeps ||
    signals.hasReactOrVueOrSvelte ||
    signals.hasTsxOrJsx ||
    signals.hasViteOrNextOrWebpack;

  // Prefer web-ui only with workspace UI signals, or a decisive prompt hit
  // that still beats polyglot. Bare prompt noise must not override TS backends.
  if (
    webScore >= 3 &&
    webScore >= polyglotScore &&
    (hasStrongWebWorkspace || webScore >= 5)
  ) {
    reasons.push(`web-ui score=${webScore}`);
    return { domain: "web-ui", signals, reasons };
  }
  if (polyglotScore >= 3 && polyglotScore > tsScore) {
    reasons.push(`polyglot-compiled score=${polyglotScore}`);
    return { domain: "polyglot-compiled", signals, reasons };
  }
  if (tsScore >= 3 || (signals.hasPackageJson && signals.hasTsSources)) {
    reasons.push(`backend-ts score=${tsScore}`);
    return { domain: "backend-ts", signals, reasons };
  }
  reasons.push("fallback-generic");
  return { domain: "generic", signals, reasons };
}

export function formatDomainGuidanceBlock(
  domain: TaskPromptDomain,
  sections: readonly DomainGuidanceSection[] = DOMAIN_GUIDANCE_SECTIONS,
): {
  block: string;
  keptSectionIds: DomainGuidanceSectionId[];
  omittedSectionIds: DomainGuidanceSectionId[];
} {
  const kept: DomainGuidanceSection[] = [];
  const omitted: DomainGuidanceSectionId[] = [];
  for (const section of sections) {
    if (sectionApplies(section, domain)) kept.push(section);
    else omitted.push(section.id);
  }
  const block =
    kept.length === 0
      ? ""
      : ["## Task-domain guidance", "", ...kept.map((s) => s.text)].join(
          "\n\n",
        );
  return {
    block,
    keptSectionIds: kept.map((s) => s.id),
    omittedSectionIds: omitted,
  };
}

export function formatFullDomainGuidanceBlock(
  sections: readonly DomainGuidanceSection[] = DOMAIN_GUIDANCE_SECTIONS,
): string {
  if (sections.length === 0) return "";
  return ["## Task-domain guidance", "", ...sections.map((s) => s.text)].join(
    "\n\n",
  );
}

function appendToolAppendix(
  description: string | undefined,
  appendix: string,
): string {
  const base = (description ?? "").trimEnd();
  if (!base) return appendix.trim();
  if (base.includes(appendix.trim())) return base;
  return `${base}${appendix}`;
}

/**
 * Build the unpruned tool-description catalog size (all appendices applied).
 */
export function applyAllToolGuidanceAppendices(
  tools: readonly ModelToolDefinition[],
  appendices: readonly DomainToolGuidanceAppendix[] = DOMAIN_TOOL_GUIDANCE_APPENDICES,
): ModelToolDefinition[] {
  return tools.map((tool) => {
    const name = tool.function.name;
    const mine = appendices.filter((a) => a.toolName === name);
    if (mine.length === 0) return tool;
    let description = tool.function.description;
    for (const appendix of mine) {
      description = appendToolAppendix(description, appendix.text);
    }
    return {
      ...tool,
      function: {
        ...tool.function,
        description,
      },
    };
  });
}

/**
 * Apply only domain-matching tool-guidance appendices.
 */
export function pruneToolGuidanceAppendices(
  tools: readonly ModelToolDefinition[],
  domain: TaskPromptDomain,
  appendices: readonly DomainToolGuidanceAppendix[] = DOMAIN_TOOL_GUIDANCE_APPENDICES,
): {
  tools: ModelToolDefinition[];
  charsSaved: number;
} {
  const full = applyAllToolGuidanceAppendices(tools, appendices);
  const pruned = tools.map((tool) => {
    const name = tool.function.name;
    const mine = appendices.filter(
      (a) => a.toolName === name && sectionApplies(a, domain),
    );
    if (mine.length === 0) return tool;
    let description = tool.function.description;
    for (const appendix of mine) {
      description = appendToolAppendix(description, appendix.text);
    }
    return {
      ...tool,
      function: {
        ...tool.function,
        description,
      },
    };
  });
  const fullChars = full.reduce(
    (sum, t) => sum + (t.function.description?.length ?? 0),
    0,
  );
  const prunedChars = pruned.reduce(
    (sum, t) => sum + (t.function.description?.length ?? 0),
    0,
  );
  return {
    tools: pruned,
    charsSaved: Math.max(0, fullChars - prunedChars),
  };
}

/**
 * Classify once + prune static system (and optional tool) guidance.
 * Safe to call only at run start — result must be frozen for the whole run.
 */
export function prunePromptForTaskDomain(input: {
  workspaceRoot: string;
  userPrompt: string;
  systemPrompt: string;
  tools?: readonly ModelToolDefinition[];
  /** Force a domain (tests). */
  domain?: TaskPromptDomain;
  signals?: WorkspaceDomainSignals;
}): PromptDomainPruneResult {
  const classification =
    input.domain !== undefined
      ? {
          domain: input.domain,
          signals:
            input.signals ??
            collectWorkspaceDomainSignals({
              workspaceRoot: input.workspaceRoot,
              userPrompt: input.userPrompt,
            }),
          reasons: [`forced:${input.domain}`],
        }
      : classifyTaskDomain({
          workspaceRoot: input.workspaceRoot,
          userPrompt: input.userPrompt,
          ...(input.signals ? { signals: input.signals } : {}),
        });

  const domain = classification.domain;
  const prunedGuidance = formatDomainGuidanceBlock(domain);
  const fullGuidance = formatFullDomainGuidanceBlock();

  const base = input.systemPrompt.trimEnd();
  const systemPrompt = prunedGuidance.block
    ? `${base}\n\n${prunedGuidance.block}`
    : base;
  const fullSystemPrompt = fullGuidance
    ? `${base}\n\n${fullGuidance}`
    : base;

  let tools: ModelToolDefinition[] | undefined;
  let toolCharsSaved = 0;
  if (input.tools) {
    const prunedTools = pruneToolGuidanceAppendices(input.tools, domain);
    tools = prunedTools.tools;
    toolCharsSaved = prunedTools.charsSaved;
  }

  const systemCharsSaved = Math.max(
    0,
    fullSystemPrompt.length - systemPrompt.length,
  );

  return {
    domain,
    systemPrompt,
    fullSystemPrompt,
    keptSectionIds: prunedGuidance.keptSectionIds,
    omittedSectionIds: prunedGuidance.omittedSectionIds,
    prunedPromptCharsSaved: systemCharsSaved + toolCharsSaved,
    ...(tools ? { tools } : {}),
    classification,
  };
}

/** Heuristic: diagnostic text looks like an import / missing-symbol error. */
export function isImportOrSymbolDiagnostic(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/Cannot find module ['"][^'"]+['"]/u.test(t)) return true;
  if (/TS2307\b/u.test(t)) return true;
  if (/TS2339\b/u.test(t)) return true;
  if (/TS2305\b/u.test(t)) return true;
  if (
    /(?:Property|Module) ['"]?[\w$]+['"]? (?:does not exist|has no exported member)/iu.test(
      t,
    )
  ) {
    return true;
  }
  if (/AttributeError:/u.test(t)) return true;
  if (/undefined:\s*\w+/u.test(t)) return true;
  if (/Module not found/iu.test(t)) return true;
  return false;
}

/**
 * Extract import/symbol diagnostic lines from an edit/write tool result
 * (inline `[TS Diagnostics]` block and/or `data.tsDiagnostics`).
 */
export function extractImportOrSymbolDiagnostics(input: {
  content?: string;
  data?: unknown;
}): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed || seen.has(trimmed)) return;
    if (!isImportOrSymbolDiagnostic(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };

  const data = input.data;
  if (data && typeof data === "object") {
    const diag = (data as { tsDiagnostics?: unknown }).tsDiagnostics;
    if (Array.isArray(diag)) {
      for (const entry of diag) {
        if (typeof entry === "string") push(entry);
      }
    }
  }

  const content = input.content ?? "";
  if (content.includes("[TS Diagnostics]")) {
    for (const line of content.split(/\r?\n/u)) {
      push(line);
    }
  } else if (isImportOrSymbolDiagnostic(content)) {
    push(content.slice(0, 500));
  }

  return out;
}

export const IMPORT_SYMBOL_DIAG_HINT_MARKER = "[DEPENDENCY_SIGNATURE_HINT]";
export const IMPORT_SYMBOL_DIAG_HINT_LIMIT = 2;

export function formatImportSymbolDiagEvent(input: {
  turn: number;
  timestamp: string;
  hintIndex: number;
  path?: string;
}): {
  kind: "import_symbol_diagnostic_hint";
  turn: number;
  timestamp: string;
  hintIndex: number;
  path?: string;
} {
  return {
    kind: "import_symbol_diagnostic_hint",
    turn: input.turn,
    timestamp: input.timestamp,
    hintIndex: input.hintIndex,
    ...(input.path ? { path: input.path } : {}),
  };
}
