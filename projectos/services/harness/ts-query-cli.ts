/**
 * On-demand TypeScript query CLI (Path C V9-3).
 *
 * Zero-daemon helper for semantic symbol / reference / diagnostic queries via
 * the TypeScript Compiler API (`createProgram` + `getPreEmitDiagnostics`).
 * Invoked through the existing golden `bash` primitive — no new LLM tool schemas.
 *
 *   npx tsx services/harness/ts-query-cli.ts symbols <file>
 *   npx tsx services/harness/ts-query-cli.ts refs <symbolName>
 *   npx tsx services/harness/ts-query-cli.ts diag [file]
 *
 * Programmatic: {@link queryTypeScriptProject}.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

/** Single optional hint line — inject only when a TS workspace is in play. */
export const TS_QUERY_CLI_HINT =
  "Optional: semantic TS lookup via `npx tsx services/harness/ts-query-cli.ts symbols|refs|diag …` (no new tools).";

const DEFAULT_MAX_DIAG = 40;
const DEFAULT_MAX_REFS = 80;
const DEFAULT_MAX_SYMBOLS = 200;

export type TsQueryCommand = "symbols" | "refs" | "diag";

export interface TsQueryOptions {
  /** Absolute workspace / project root (must contain or resolve a tsconfig). */
  workspaceRoot: string;
  command: TsQueryCommand;
  /**
   * `symbols` / `diag`: file path (workspace-relative or absolute).
   * `refs`: symbol name.
   * `diag` may omit target to scan the whole program (still capped).
   */
  target?: string;
  /** Optional path to tsconfig (absolute or workspace-relative). */
  tsconfigPath?: string;
  /** Cap on diagnostics / refs / symbols lines (token budget). */
  maxResults?: number;
}

export interface TsSymbolInfo {
  name: string;
  kind:
    | "class"
    | "interface"
    | "type"
    | "function"
    | "method"
    | "enum"
    | "const"
    | "variable"
    | "namespace";
  line: number;
  column: number;
  signature: string;
  exported: boolean;
  containerName?: string;
}

export interface TsRefSite {
  file: string;
  line: number;
  column: number;
  snippet: string;
  isDefinition: boolean;
}

export interface TsDiagnosticInfo {
  file: string;
  line: number;
  column: number;
  code: string;
  message: string;
  category: "error" | "warning" | "suggestion" | "message";
}

export interface TsQueryResult {
  ok: boolean;
  command: TsQueryCommand;
  /** Compact CLI text (token-efficient). */
  text: string;
  symbols?: TsSymbolInfo[];
  definition?: TsRefSite;
  references?: TsRefSite[];
  diagnostics?: TsDiagnosticInfo[];
  truncated?: boolean;
  error?: string;
  elapsedMs: number;
}

/**
 * Return {@link TS_QUERY_CLI_HINT} only when the context looks TypeScript-related.
 * Callers decide whether to append; never bloat the base system prompt.
 */
export function tsQueryHintWhenRelevant(context: {
  hasTsconfig?: boolean;
  filePath?: string;
  prompt?: string;
}): string {
  if (context.hasTsconfig) return TS_QUERY_CLI_HINT;
  const path = context.filePath ?? "";
  if (/\.[cm]?tsx?$/i.test(path)) return TS_QUERY_CLI_HINT;
  const prompt = (context.prompt ?? "").toLowerCase();
  if (
    /\b(typescript|\.tsx?\b|tsconfig|type\s*error|tsc\b|interface\b|type\s+\w+)/i
      .test(prompt)
  ) {
    return TS_QUERY_CLI_HINT;
  }
  return "";
}

function findTsconfig(
  workspaceRoot: string,
  preferred?: string,
): string | undefined {
  if (preferred) {
    const candidate = preferred.startsWith("/")
      ? preferred
      : join(workspaceRoot, preferred);
    if (existsSync(candidate)) return resolve(candidate);
  }
  for (const name of ["tsconfig.json", "tsconfig.build.json"]) {
    const candidate = join(workspaceRoot, name);
    if (existsSync(candidate)) return resolve(candidate);
  }
  return undefined;
}

function loadProgram(
  workspaceRoot: string,
  tsconfigPath?: string,
): {
  program: ts.Program;
  checker: ts.TypeChecker;
  configPath: string;
} | { error: string } {
  const configPath = findTsconfig(workspaceRoot, tsconfigPath);
  if (!configPath) {
    return { error: `No tsconfig.json under ${workspaceRoot}` };
  }

  const configFile = ts.readConfigFile(configPath, (p) => {
    try {
      return readFileSync(p, "utf8");
    } catch {
      return undefined;
    }
  });
  if (configFile.error) {
    return {
      error: ts.flattenDiagnosticMessageText(configFile.error.messageText, "\n"),
    };
  }

  const parsed = ts.parseJsonConfigFileContent(
    configFile.config,
    ts.sys,
    dirname(configPath),
    undefined,
    configPath,
  );

  // Skip emit; keep diagnostics + checker cheap.
  const options: ts.CompilerOptions = {
    ...parsed.options,
    noEmit: true,
    skipLibCheck: parsed.options.skipLibCheck ?? true,
  };

  const program = ts.createProgram({
    rootNames: parsed.fileNames,
    options,
    ...(parsed.projectReferences
      ? { projectReferences: parsed.projectReferences }
      : {}),
  });
  return { program, checker: program.getTypeChecker(), configPath };
}

function toRel(workspaceRoot: string, absolute: string): string {
  const rel = relative(workspaceRoot, absolute);
  return rel.startsWith("..") ? absolute : rel.replace(/\\/g, "/");
}

function resolveTargetFile(
  workspaceRoot: string,
  target: string | undefined,
): string | undefined {
  if (!target?.trim()) return undefined;
  const trimmed = target.trim();
  const absolute = isAbsolute(trimmed)
    ? resolve(trimmed)
    : resolve(workspaceRoot, trimmed);
  return absolute;
}

function locOf(node: ts.Node): { line: number; column: number } {
  const sf = node.getSourceFile();
  const start = node.getStart(sf, /*includeJsDoc*/ false);
  const { line, character } = sf.getLineAndCharacterOfPosition(start);
  return { line: line + 1, column: character + 1 };
}

function lineSnippet(sf: ts.SourceFile, line1: number): string {
  const text = sf.getFullText();
  const start = sf.getPositionOfLineAndCharacter(Math.max(0, line1 - 1), 0);
  let end = text.indexOf("\n", start);
  if (end < 0) end = text.length;
  return text.slice(start, end).replace(/\s+$/u, "").trim();
}

function isExported(node: ts.Node): boolean {
  const flags = ts.getCombinedModifierFlags(node as ts.Declaration);
  if (flags & ts.ModifierFlags.Export) return true;
  // export default
  if (
    ts.canHaveModifiers(node) &&
    ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
  ) {
    return true;
  }
  // export { Foo }
  return false;
}

function signatureFor(
  checker: ts.TypeChecker,
  node: ts.NamedDeclaration,
  kind: TsSymbolInfo["kind"],
  name: string,
): string {
  try {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isMethodSignature(node) ||
      ts.isConstructorDeclaration(node)
    ) {
      const sig = checker.getSignatureFromDeclaration(node);
      if (sig) {
        return checker.signatureToString(
          sig,
          node,
          ts.TypeFormatFlags.WriteArrowStyleSignature |
            ts.TypeFormatFlags.NoTruncation,
        );
      }
    }
    if (
      ts.isVariableDeclaration(node) &&
      node.name &&
      ts.isIdentifier(node.name)
    ) {
      const type = checker.getTypeAtLocation(node);
      return `${kind} ${name}: ${checker.typeToString(type)}`;
    }
    if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) {
      return `${kind} ${name}`;
    }
    if (ts.isTypeAliasDeclaration(node)) {
      return `type ${name} = ${node.type.getText(node.getSourceFile())}`;
    }
    if (ts.isEnumDeclaration(node)) {
      return `enum ${name}`;
    }
  } catch {
    // fall through
  }
  return `${kind} ${name}`;
}

function collectSymbolsInFile(
  program: ts.Program,
  checker: ts.TypeChecker,
  absoluteFile: string,
  maxResults: number,
): { symbols: TsSymbolInfo[]; truncated: boolean } {
  const sf = program.getSourceFile(absoluteFile);
  if (!sf) return { symbols: [], truncated: false };

  const symbols: TsSymbolInfo[] = [];
  let truncated = false;

  const push = (
    node: ts.NamedDeclaration,
    kind: TsSymbolInfo["kind"],
    name: string,
    exported: boolean,
    containerName?: string,
  ): void => {
    if (symbols.length >= maxResults) {
      truncated = true;
      return;
    }
    const { line, column } = locOf(node.name ?? node);
    symbols.push({
      name,
      kind,
      line,
      column,
      signature: signatureFor(checker, node, kind, name),
      exported,
      ...(containerName ? { containerName } : {}),
    });
  };

  const visitTopLevel = (node: ts.Node): void => {
    if (truncated) return;

    if (ts.isClassDeclaration(node) && node.name) {
      const exported = isExported(node);
      push(node, "class", node.name.text, exported);
      for (const member of node.members) {
        if (truncated) break;
        if (
          (ts.isMethodDeclaration(member) || ts.isMethodSignature(member)) &&
          member.name &&
          ts.isIdentifier(member.name)
        ) {
          push(member, "method", member.name.text, exported, node.name.text);
        }
      }
      return;
    }

    if (ts.isInterfaceDeclaration(node) && node.name) {
      const exported = isExported(node);
      push(node, "interface", node.name.text, exported);
      for (const member of node.members) {
        if (truncated) break;
        if (
          ts.isMethodSignature(member) &&
          member.name &&
          ts.isIdentifier(member.name)
        ) {
          push(member, "method", member.name.text, exported, node.name.text);
        }
      }
      return;
    }

    if (ts.isTypeAliasDeclaration(node)) {
      push(node, "type", node.name.text, isExported(node));
      return;
    }

    if (ts.isEnumDeclaration(node)) {
      push(node, "enum", node.name.text, isExported(node));
      return;
    }

    if (ts.isFunctionDeclaration(node) && node.name) {
      push(node, "function", node.name.text, isExported(node));
      return;
    }

    if (ts.isModuleDeclaration(node) && ts.isIdentifier(node.name)) {
      push(node, "namespace", node.name.text, isExported(node));
      return;
    }

    if (ts.isVariableStatement(node)) {
      const exported = isExported(node);
      for (const decl of node.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) continue;
        const kind: TsSymbolInfo["kind"] =
          (node.declarationList.flags & ts.NodeFlags.Const) !== 0
            ? "const"
            : "variable";
        push(decl, kind, decl.name.text, exported);
      }
      return;
    }

    // export { Foo as Bar } — surface re-exports as exported aliases
    if (ts.isExportDeclaration(node) && node.exportClause &&
      ts.isNamedExports(node.exportClause)
    ) {
      for (const el of node.exportClause.elements) {
        if (truncated) break;
        const name = (el.name ?? el.propertyName)?.getText(sf);
        if (!name) continue;
        const { line, column } = locOf(el);
        symbols.push({
          name,
          kind: "const",
          line,
          column,
          signature: `export ${name}`,
          exported: true,
        });
      }
    }
  };

  for (const stmt of sf.statements) {
    visitTopLevel(stmt);
    if (truncated) break;
  }

  return { symbols, truncated };
}

function unwrapSymbol(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  if (symbol.flags & ts.SymbolFlags.Alias) {
    try {
      return checker.getAliasedSymbol(symbol);
    } catch {
      return symbol;
    }
  }
  return symbol;
}

function findSymbolDefinitions(
  program: ts.Program,
  checker: ts.TypeChecker,
  workspaceRoot: string,
  symbolName: string,
): { symbol: ts.Symbol; definition: TsRefSite }[] {
  const hits: { symbol: ts.Symbol; definition: TsRefSite }[] = [];
  const seen = new Set<ts.Symbol>();

  for (const sf of program.getSourceFiles()) {
    if (sf.isDeclarationFile) continue;
    if (sf.fileName.includes("node_modules")) continue;
    const rel = toRel(workspaceRoot, sf.fileName);
    if (rel.includes("node_modules")) continue;

    const visit = (node: ts.Node): void => {
      if (
        ts.isClassDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isEnumDeclaration(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isMethodSignature(node) ||
        ts.isModuleDeclaration(node)
      ) {
        const named = node as ts.NamedDeclaration;
        if (
          named.name &&
          ts.isIdentifier(named.name) &&
          named.name.text === symbolName
        ) {
          const sym = checker.getSymbolAtLocation(named.name);
          if (sym && !seen.has(sym)) {
            seen.add(sym);
            const { line, column } = locOf(named.name);
            hits.push({
              symbol: unwrapSymbol(checker, sym),
              definition: {
                file: rel,
                line,
                column,
                snippet: lineSnippet(sf, line),
                isDefinition: true,
              },
            });
          }
        }
      }

      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
        node.name.text === symbolName
      ) {
        const sym = checker.getSymbolAtLocation(node.name);
        if (sym && !seen.has(sym)) {
          seen.add(sym);
          const { line, column } = locOf(node.name);
          hits.push({
            symbol: unwrapSymbol(checker, sym),
            definition: {
              file: rel,
              line,
              column,
              snippet: lineSnippet(sf, line),
              isDefinition: true,
            },
          });
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(sf);
  }

  return hits;
}

function collectReferences(
  program: ts.Program,
  checker: ts.TypeChecker,
  workspaceRoot: string,
  target: ts.Symbol,
  maxResults: number,
): { references: TsRefSite[]; truncated: boolean } {
  const targetId = unwrapSymbol(checker, target);
  const references: TsRefSite[] = [];
  let truncated = false;

  for (const sf of program.getSourceFiles()) {
    if (sf.isDeclarationFile) continue;
    if (sf.fileName.includes("node_modules")) continue;
    const rel = toRel(workspaceRoot, sf.fileName);
    if (rel.includes("node_modules")) continue;

    const visit = (node: ts.Node): void => {
      if (truncated) return;
      if (ts.isIdentifier(node) && node.text === targetId.getName()) {
        const sym = checker.getSymbolAtLocation(node);
        if (!sym) {
          ts.forEachChild(node, visit);
          return;
        }
        const resolved = unwrapSymbol(checker, sym);
        if (resolved === targetId || sym === targetId) {
          if (references.length >= maxResults) {
            truncated = true;
            return;
          }
          const { line, column } = locOf(node);
          const isDefinition = Boolean(
            sym.declarations?.some((d) => d === node.parent || d === node),
          );
          // Prefer declaration-site flag when the identifier is the name of its decl.
          const parent = node.parent;
          const declName =
            (ts.isClassDeclaration(parent) ||
              ts.isInterfaceDeclaration(parent) ||
              ts.isTypeAliasDeclaration(parent) ||
              ts.isEnumDeclaration(parent) ||
              ts.isFunctionDeclaration(parent) ||
              ts.isMethodDeclaration(parent) ||
              ts.isVariableDeclaration(parent) ||
              ts.isModuleDeclaration(parent)) &&
            (parent as ts.NamedDeclaration).name === node;

          references.push({
            file: rel,
            line,
            column,
            snippet: lineSnippet(sf, line),
            isDefinition: Boolean(declName) || isDefinition,
          });
        }
      }
      ts.forEachChild(node, visit);
    };

    visit(sf);
    if (truncated) break;
  }

  return { references, truncated };
}

function mapCategory(
  category: ts.DiagnosticCategory,
): TsDiagnosticInfo["category"] {
  switch (category) {
    case ts.DiagnosticCategory.Error:
      return "error";
    case ts.DiagnosticCategory.Warning:
      return "warning";
    case ts.DiagnosticCategory.Suggestion:
      return "suggestion";
    default:
      return "message";
  }
}

function collectDiagnostics(
  program: ts.Program,
  workspaceRoot: string,
  filterFile: string | undefined,
  maxResults: number,
): { diagnostics: TsDiagnosticInfo[]; truncated: boolean } {
  const all = ts.getPreEmitDiagnostics(program);
  const diagnostics: TsDiagnosticInfo[] = [];
  let truncated = false;

  for (const d of all) {
    if (!d.file || d.start === undefined) continue;
    const abs = d.file.fileName;
    if (abs.includes("node_modules")) continue;
    if (filterFile && resolve(abs) !== resolve(filterFile)) continue;

    if (diagnostics.length >= maxResults) {
      truncated = true;
      break;
    }

    const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
    diagnostics.push({
      file: toRel(workspaceRoot, abs),
      line: line + 1,
      column: character + 1,
      code: `TS${d.code}`,
      message: ts.flattenDiagnosticMessageText(d.messageText, " "),
      category: mapCategory(d.category),
    });
  }

  return { diagnostics, truncated };
}

function formatSymbols(symbols: TsSymbolInfo[], truncated: boolean): string {
  if (symbols.length === 0) return "symbols: (none)";
  const lines = symbols.map((s) => {
    const exp = s.exported ? "export " : "";
    const container = s.containerName ? `${s.containerName}.` : "";
    return `${s.line}:${s.column} ${exp}${s.kind} ${container}${s.name} — ${s.signature}`;
  });
  if (truncated) lines.push(`… truncated (${symbols.length} shown)`);
  return lines.join("\n");
}

function formatRefs(
  definition: TsRefSite | undefined,
  references: TsRefSite[],
  truncated: boolean,
): string {
  const lines: string[] = [];
  if (definition) {
    lines.push(
      `definition: ${definition.file}:${definition.line}:${definition.column}`,
      `  ${definition.snippet}`,
    );
  } else {
    lines.push("definition: (not found)");
  }
  const refs = references.filter((r) => !r.isDefinition || !definition ||
    r.file !== definition.file || r.line !== definition.line);
  lines.push(`references: ${refs.length}${truncated ? "+" : ""}`);
  for (const r of refs) {
    lines.push(
      `  ${r.file}:${r.line}:${r.column}${r.isDefinition ? " (def)" : ""}`,
      `    ${r.snippet}`,
    );
  }
  if (truncated) lines.push("… truncated");
  return lines.join("\n");
}

function formatDiagnostics(
  diagnostics: TsDiagnosticInfo[],
  truncated: boolean,
): string {
  if (diagnostics.length === 0) return "diag: clean (0)";
  const lines = diagnostics.map(
    (d) =>
      `${d.file}:${d.line}:${d.column} ${d.code}: ${d.message}`,
  );
  if (truncated) lines.push(`… truncated (${diagnostics.length} shown)`);
  return lines.join("\n");
}

/**
 * Run a semantic TypeScript query against the workspace tsconfig.
 * Fast path: single `createProgram` — no `npx tsc` subprocess.
 */
export function queryTypeScriptProject(options: TsQueryOptions): TsQueryResult {
  const started = Date.now();
  const workspaceRoot = resolve(options.workspaceRoot);
  const command = options.command;

  const loaded = loadProgram(workspaceRoot, options.tsconfigPath);
  if ("error" in loaded) {
    return {
      ok: false,
      command,
      text: `error: ${loaded.error}`,
      error: loaded.error,
      elapsedMs: Date.now() - started,
    };
  }

  const { program, checker } = loaded;

  try {
    if (command === "symbols") {
      const file = resolveTargetFile(workspaceRoot, options.target);
      if (!file) {
        return {
          ok: false,
          command,
          text: "error: symbols requires <file>",
          error: "symbols requires <file>",
          elapsedMs: Date.now() - started,
        };
      }
      if (!existsSync(file)) {
        return {
          ok: false,
          command,
          text: `error: file not found: ${options.target}`,
          error: `file not found: ${options.target}`,
          elapsedMs: Date.now() - started,
        };
      }
      const max = options.maxResults ?? DEFAULT_MAX_SYMBOLS;
      const { symbols, truncated } = collectSymbolsInFile(
        program,
        checker,
        file,
        max,
      );
      const text = formatSymbols(symbols, truncated);
      return {
        ok: true,
        command,
        text,
        symbols,
        truncated,
        elapsedMs: Date.now() - started,
      };
    }

    if (command === "refs") {
      const name = options.target?.trim();
      if (!name) {
        return {
          ok: false,
          command,
          text: "error: refs requires <symbolName>",
          error: "refs requires <symbolName>",
          elapsedMs: Date.now() - started,
        };
      }
      const max = options.maxResults ?? DEFAULT_MAX_REFS;
      const defs = findSymbolDefinitions(
        program,
        checker,
        workspaceRoot,
        name,
      );
      if (defs.length === 0) {
        return {
          ok: false,
          command,
          text: `definition: (not found)\nreferences: 0\nerror: symbol '${name}' not found`,
          error: `symbol '${name}' not found`,
          references: [],
          elapsedMs: Date.now() - started,
        };
      }
      // Prefer exported / first hit.
      const primary = defs[0]!;
      const { references, truncated } = collectReferences(
        program,
        checker,
        workspaceRoot,
        primary.symbol,
        max,
      );
      const text = formatRefs(primary.definition, references, truncated);
      return {
        ok: true,
        command,
        text,
        definition: primary.definition,
        references,
        truncated,
        elapsedMs: Date.now() - started,
      };
    }

    // diag
    const file = resolveTargetFile(workspaceRoot, options.target);
    const max = options.maxResults ?? DEFAULT_MAX_DIAG;
    const { diagnostics, truncated } = collectDiagnostics(
      program,
      workspaceRoot,
      file,
      max,
    );
    const text = formatDiagnostics(diagnostics, truncated);
    return {
      ok: true,
      command,
      text,
      diagnostics,
      truncated,
      elapsedMs: Date.now() - started,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      command,
      text: `error: ${message}`,
      error: message,
      elapsedMs: Date.now() - started,
    };
  }
}

export function formatTsQueryUsage(): string {
  return [
    "Usage: ts-query-cli <symbols|refs|diag> <target> [--root <dir>] [--tsconfig <path>] [--max <n>]",
    "  symbols <file>         List exported/top-level symbols with line + signature",
    "  refs <symbolName>      Semantic definition + type-checked references",
    "  diag [file]            Compact TypeScript diagnostics (capped)",
  ].join("\n");
}

/**
 * CLI entry used by `node` / `tsx`. Returns process exit code.
 */
export function runTsQueryCli(
  argv: readonly string[],
  cwd: string = process.cwd(),
): number {
  const args = [...argv];
  if (args.length === 0 || args[0] === "-h" || args[0] === "--help") {
    console.log(formatTsQueryUsage());
    return args.length === 0 ? 1 : 0;
  }

  const command = args.shift() as string;
  if (command !== "symbols" && command !== "refs" && command !== "diag") {
    console.error(`Unknown command: ${command}`);
    console.error(formatTsQueryUsage());
    return 1;
  }

  let workspaceRoot = cwd;
  let tsconfigPath: string | undefined;
  let maxResults: number | undefined;
  const positional: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--root" && args[i + 1]) {
      workspaceRoot = resolve(cwd, args[++i]!);
    } else if (a === "--tsconfig" && args[i + 1]) {
      tsconfigPath = args[++i];
    } else if (a === "--max" && args[i + 1]) {
      maxResults = Number(args[++i]);
    } else if (a.startsWith("-")) {
      console.error(`Unknown flag: ${a}`);
      return 1;
    } else {
      positional.push(a);
    }
  }

  const target = positional[0];
  const result = queryTypeScriptProject({
    workspaceRoot,
    command,
    ...(target !== undefined ? { target } : {}),
    ...(tsconfigPath !== undefined ? { tsconfigPath } : {}),
    ...(maxResults !== undefined && Number.isFinite(maxResults)
      ? { maxResults }
      : {}),
  });

  console.log(result.text);
  return result.ok ? 0 : 1;
}

function isDirectCliExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const self = fileURLToPath(import.meta.url);
    return resolve(entry) === resolve(self) ||
      pathToFileURL(resolve(entry)).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isDirectCliExecution()) {
  const code = runTsQueryCli(process.argv.slice(2));
  process.exitCode = code;
}
