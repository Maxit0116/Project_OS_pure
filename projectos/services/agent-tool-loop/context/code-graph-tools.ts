/**
 * AG-10 Code Graph tools for AgentToolLoop — symbol references + impact subgraph
 * in a single tool call (avoids blind recursive greps).
 *
 * Prefers `projectos/services/code-graph` adapter exports; falls back to a
 * lightweight import/reference scanner when the graph backend is unavailable.
 */

import { readFileSync } from "node:fs";
import { extname } from "node:path";

import {
  graphFileFacts,
  graphImpactOverlay,
  graphLookupSymbols,
} from "../../code-graph/adapter.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import {
  assertWorkspaceRelative,
  resolveWorkspaceFile,
  walkWorkspaceFiles,
} from "../path-safety.js";
import type { AgentToolDefinition, AgentToolExecutionContext } from "../types.js";

const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);

export const CODE_GRAPH_CONTEXT_TOOL_NAMES = [
  "get_symbol_references",
  "get_impact_subgraph",
] as const;

export type CodeGraphContextToolName =
  (typeof CODE_GRAPH_CONTEXT_TOOL_NAMES)[number];

export interface SymbolReferenceHit {
  path: string;
  name: string;
  line: number;
  kind: "definition" | "caller" | "importer" | "reference";
  snippet?: string;
}

export interface SymbolReferencesResult {
  symbol: string;
  definitions: SymbolReferenceHit[];
  references: SymbolReferenceHit[];
  source: "codegraph" | "heuristic";
}

export interface ImpactSubgraphNode {
  path: string;
  role: "target" | "caller" | "callee" | "importer" | "dependent";
  symbols?: string[];
}

export interface ImpactSubgraphEdge {
  from: string;
  to: string;
  kind: "calls" | "imports" | "depends";
  fromName?: string;
  toName?: string;
  line?: number;
}

export interface ImpactSubgraphResult {
  targetPath: string;
  symbolName?: string;
  nodes: ImpactSubgraphNode[];
  edges: ImpactSubgraphEdge[];
  impactFiles: string[];
  source: "codegraph" | "heuristic";
}

export interface CodeGraphContextToolOptions {
  /** Optional injectable backends for tests / custom providers. */
  getSymbolReferences?: (
    input: {
      workspaceRoot: string;
      symbol: string;
      path?: string;
      limit?: number;
    },
    ctx: AgentToolExecutionContext,
  ) => Promise<SymbolReferencesResult> | SymbolReferencesResult;
  getImpactSubgraph?: (
    input: {
      workspaceRoot: string;
      path: string;
      symbolName?: string;
      limit?: number;
    },
    ctx: AgentToolExecutionContext,
  ) => Promise<ImpactSubgraphResult> | ImpactSubgraphResult;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asPositiveInt(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 1) {
    return Math.floor(value);
  }
  return fallback;
}

function readWorkspaceText(
  workspaceRoot: string,
  relativePath: string,
): string | null {
  try {
    const abs = resolveWorkspaceFile(workspaceRoot, relativePath);
    return readFileSync(abs, "utf8");
  } catch {
    return null;
  }
}

function findDefinitionLines(
  source: string,
  symbol: string,
): Array<{ line: number; snippet: string }> {
  const lines = source.split(/\r?\n/u);
  const out: Array<{ line: number; snippet: string }> = [];
  const patterns = [
    new RegExp(
      `\\bexport\\s+(?:default\\s+)?(?:async\\s+)?(?:function|const|let|var|class|interface|type|enum)\\s+${escapeRegExp(symbol)}\\b`,
    ),
    new RegExp(
      `\\b(?:function|class|const|let|var|interface|type|enum)\\s+${escapeRegExp(symbol)}\\b`,
    ),
  ];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (patterns.some((re) => re.test(line))) {
      out.push({ line: i + 1, snippet: line.trim().slice(0, 160) });
    }
  }
  return out;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findReferenceLines(
  source: string,
  symbol: string,
): Array<{ line: number; snippet: string; kind: "importer" | "reference" }> {
  const lines = source.split(/\r?\n/u);
  const out: Array<{
    line: number;
    snippet: string;
    kind: "importer" | "reference";
  }> = [];
  const importRe = new RegExp(
    `\\bimport\\b[\\s\\S]{0,120}\\b${escapeRegExp(symbol)}\\b`,
  );
  const nameRe = new RegExp(`\\b${escapeRegExp(symbol)}\\b`);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (!nameRe.test(line)) continue;
    const kind = /^\s*import\b/.test(line) || importRe.test(line)
      ? "importer"
      : "reference";
    // Skip the export definition line itself when scanning references.
    if (
      /\bexport\b/.test(line) &&
      new RegExp(
        `\\b(?:function|const|let|var|class|interface|type|enum)\\s+${escapeRegExp(symbol)}\\b`,
      ).test(line)
    ) {
      continue;
    }
    out.push({ line: i + 1, snippet: line.trim().slice(0, 160), kind });
  }
  return out;
}

function heuristicSymbolReferences(input: {
  workspaceRoot: string;
  symbol: string;
  path?: string;
  limit: number;
}): SymbolReferencesResult {
  const files = walkWorkspaceFiles({
    workspaceRoot: input.workspaceRoot,
    maxEntries: 1_500,
  }).filter((path) => CODE_EXTENSIONS.has(extname(path).toLowerCase()));

  const definitions: SymbolReferenceHit[] = [];
  const references: SymbolReferenceHit[] = [];

  for (const path of files) {
    if (input.path && path !== input.path) {
      // Still allow references from other files; only constrain definitions.
    }
    const source = readWorkspaceText(input.workspaceRoot, path);
    if (source === null) continue;

    if (!input.path || path === input.path) {
      for (const hit of findDefinitionLines(source, input.symbol)) {
        definitions.push({
          path,
          name: input.symbol,
          line: hit.line,
          kind: "definition",
          snippet: hit.snippet,
        });
      }
    }

    for (const hit of findReferenceLines(source, input.symbol)) {
      if (definitions.some((d) => d.path === path && d.line === hit.line)) {
        continue;
      }
      references.push({
        path,
        name: input.symbol,
        line: hit.line,
        kind: hit.kind,
        snippet: hit.snippet,
      });
      if (references.length >= input.limit) break;
    }
    if (references.length >= input.limit) break;
  }

  return {
    symbol: input.symbol,
    definitions,
    references: references.slice(0, input.limit),
    source: "heuristic",
  };
}

function heuristicImpactSubgraph(input: {
  workspaceRoot: string;
  path: string;
  symbolName?: string;
  limit: number;
}): ImpactSubgraphResult {
  const targetPath = assertWorkspaceRelative(input.path);
  const nodes = new Map<string, ImpactSubgraphNode>();
  const edges: ImpactSubgraphEdge[] = [];
  nodes.set(targetPath, {
    path: targetPath,
    role: "target",
    ...(input.symbolName ? { symbols: [input.symbolName] } : {}),
  });

  const files = walkWorkspaceFiles({
    workspaceRoot: input.workspaceRoot,
    maxEntries: 1_500,
  }).filter((path) => CODE_EXTENSIONS.has(extname(path).toLowerCase()));

  const targetBase = targetPath
    .replace(/\.(tsx|ts|jsx|js|mjs|cjs)$/u, "")
    .split("/")
    .pop()!;

  for (const path of files) {
    if (path === targetPath) continue;
    const source = readWorkspaceText(input.workspaceRoot, path);
    if (source === null) continue;
    const importsTarget =
      source.includes(targetPath) ||
      source.includes(`/${targetBase}'`) ||
      source.includes(`/${targetBase}"`) ||
      source.includes(`./${targetBase}`) ||
      source.includes(`../${targetBase}`);
    const mentionsSymbol = input.symbolName
      ? new RegExp(`\\b${escapeRegExp(input.symbolName)}\\b`).test(source)
      : false;
    if (!importsTarget && !mentionsSymbol) continue;

    nodes.set(path, {
      path,
      role: importsTarget ? "importer" : "dependent",
      ...(input.symbolName && mentionsSymbol
        ? { symbols: [input.symbolName] }
        : {}),
    });
    edges.push({
      from: path,
      to: targetPath,
      kind: importsTarget ? "imports" : "depends",
      ...(input.symbolName ? { toName: input.symbolName } : {}),
    });
    if (nodes.size > input.limit) break;
  }

  // One-hop outbound: files the target imports.
  const targetSource = readWorkspaceText(input.workspaceRoot, targetPath) ?? "";
  const importMatches = targetSource.matchAll(
    /from\s+['"]([^'"]+)['"]/g,
  );
  for (const match of importMatches) {
    const spec = match[1] ?? "";
    if (!spec.startsWith(".")) continue;
    const resolved = resolveRelativeImport(targetPath, spec);
    if (!resolved || resolved === targetPath) continue;
    if (!nodes.has(resolved)) {
      nodes.set(resolved, { path: resolved, role: "callee" });
    }
    edges.push({
      from: targetPath,
      to: resolved,
      kind: "imports",
    });
    if (nodes.size > input.limit) break;
  }

  const impactFiles = [...nodes.keys()].filter((p) => p !== targetPath);
  return {
    targetPath,
    ...(input.symbolName ? { symbolName: input.symbolName } : {}),
    nodes: [...nodes.values()],
    edges,
    impactFiles,
    source: "heuristic",
  };
}

function resolveRelativeImport(
  fromPath: string,
  specifier: string,
): string | null {
  const fromDir = fromPath.includes("/")
    ? fromPath.slice(0, fromPath.lastIndexOf("/"))
    : "";
  const parts = [...(fromDir ? fromDir.split("/") : []), ...specifier.split("/")];
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      stack.pop();
      continue;
    }
    stack.push(part);
  }
  const base = stack.join("/");
  if (!base) return null;
  if (CODE_EXTENSIONS.has(extname(base).toLowerCase())) return base;
  // Prefer .ts when extension omitted (heuristic subgraph does not stat).
  return `${base}.ts`;
}

function codeGraphSymbolReferences(input: {
  workspaceRoot: string;
  symbol: string;
  path?: string;
  limit: number;
}): SymbolReferencesResult | null {
  const lookup = graphLookupSymbols({
    workspaceRoot: input.workspaceRoot,
    name: input.symbol,
    ...(input.path ? { pathPrefix: input.path } : {}),
    exportedOnly: false,
  });
  if (!lookup) return null;

  const definitions: SymbolReferenceHit[] = lookup.symbols.map((sym) => ({
    path: sym.path,
    name: sym.name,
    line: sym.startLine,
    kind: "definition" as const,
  }));

  const references: SymbolReferenceHit[] = [];
  const paths = new Set(
    definitions.map((d) => d.path).concat(input.path ? [input.path] : []),
  );
  for (const path of paths) {
    const facts = graphFileFacts({
      workspaceRoot: input.workspaceRoot,
      path,
    });
    if (!facts) continue;
    for (const call of facts.callers) {
      if (input.symbol && call.toName !== input.symbol) continue;
      references.push({
        path: call.fromPath,
        name: call.fromName,
        line: call.fromLine,
        kind: "caller",
      });
      if (references.length >= input.limit) break;
    }
    if (references.length >= input.limit) break;
  }

  return {
    symbol: input.symbol,
    definitions,
    references: references.slice(0, input.limit),
    source: "codegraph",
  };
}

function codeGraphImpactSubgraph(input: {
  workspaceRoot: string;
  path: string;
  symbolName?: string;
  limit: number;
}): ImpactSubgraphResult | null {
  const overlay = graphImpactOverlay({
    workspaceRoot: input.workspaceRoot,
    path: input.path,
    ...(input.symbolName ? { symbolName: input.symbolName } : {}),
  });
  if (!overlay) return null;

  const callers = overlay.callers ?? [];
  const callees = overlay.callees ?? [];
  const impactFiles = overlay.impactFiles ?? [];

  const nodes = new Map<string, ImpactSubgraphNode>();
  nodes.set(input.path, {
    path: input.path,
    role: "target",
    ...(input.symbolName ? { symbols: [input.symbolName] } : {}),
  });
  const edges: ImpactSubgraphEdge[] = [];

  for (const call of callers.slice(0, input.limit)) {
    nodes.set(call.fromPath, {
      path: call.fromPath,
      role: "caller",
      symbols: [call.fromName],
    });
    edges.push({
      from: call.fromPath,
      to: call.toPath,
      kind: "calls",
      fromName: call.fromName,
      toName: call.toName,
      line: call.fromLine,
    });
  }
  for (const call of callees.slice(0, input.limit)) {
    nodes.set(call.toPath, {
      path: call.toPath,
      role: "callee",
      symbols: [call.toName],
    });
    edges.push({
      from: call.fromPath,
      to: call.toPath,
      kind: "calls",
      fromName: call.fromName,
      toName: call.toName,
      line: call.fromLine,
    });
  }
  for (const path of impactFiles.slice(0, input.limit)) {
    if (!nodes.has(path)) {
      nodes.set(path, { path, role: "dependent" });
    }
  }

  return {
    targetPath: input.path,
    ...(input.symbolName ? { symbolName: input.symbolName } : {}),
    nodes: [...nodes.values()].slice(0, input.limit + 1),
    edges: edges.slice(0, input.limit * 2),
    impactFiles: impactFiles.slice(0, input.limit),
    source: "codegraph",
  };
}

async function resolveSymbolReferences(
  input: {
    workspaceRoot: string;
    symbol: string;
    path?: string;
    limit: number;
  },
  ctx: AgentToolExecutionContext,
  options?: CodeGraphContextToolOptions,
): Promise<SymbolReferencesResult> {
  if (options?.getSymbolReferences) {
    return options.getSymbolReferences(input, ctx);
  }
  if (ctx.codeGraph) {
    const data = await ctx.codeGraph.query({
      workspaceRoot: input.workspaceRoot,
      kind: "callers",
      name: input.symbol,
      ...(input.path ? { path: input.path } : {}),
      limit: input.limit,
    });
    // Best-effort normalize injectable provider payloads.
    if (data && typeof data === "object") {
      const record = data as Partial<SymbolReferencesResult> & {
        callers?: SymbolReferenceHit[];
      };
      if (Array.isArray(record.references) || Array.isArray(record.definitions)) {
        return {
          symbol: input.symbol,
          definitions: record.definitions ?? [],
          references: record.references ?? record.callers ?? [],
          source: "codegraph",
        };
      }
    }
  }
  const fromGraph = codeGraphSymbolReferences(input);
  if (fromGraph) return fromGraph;
  return heuristicSymbolReferences(input);
}

async function resolveImpactSubgraph(
  input: {
    workspaceRoot: string;
    path: string;
    symbolName?: string;
    limit: number;
  },
  ctx: AgentToolExecutionContext,
  options?: CodeGraphContextToolOptions,
): Promise<ImpactSubgraphResult> {
  if (options?.getImpactSubgraph) {
    return options.getImpactSubgraph(input, ctx);
  }
  if (ctx.codeGraph) {
    const data = await ctx.codeGraph.query({
      workspaceRoot: input.workspaceRoot,
      kind: "file_facts",
      path: input.path,
      ...(input.symbolName ? { name: input.symbolName } : {}),
      limit: input.limit,
    });
    if (data && typeof data === "object") {
      const record = data as Partial<ImpactSubgraphResult>;
      if (Array.isArray(record.nodes) || Array.isArray(record.impactFiles)) {
        return {
          targetPath: input.path,
          ...(input.symbolName ? { symbolName: input.symbolName } : {}),
          nodes: record.nodes ?? [],
          edges: record.edges ?? [],
          impactFiles: record.impactFiles ?? [],
          source: "codegraph",
        };
      }
    }
  }
  const fromGraph = codeGraphImpactSubgraph(input);
  if (fromGraph) return fromGraph;
  return heuristicImpactSubgraph(input);
}

function policyGate(
  path: string | undefined,
  ctx: AgentToolExecutionContext,
): { ok: true } | { ok: false; content: string; data: Record<string, unknown> } {
  if (!path) return { ok: true };
  const decision = evaluateCodingToolCall(
    { tool: "get_context", path },
    ctx.policy,
    { rules: ctx.permissionRules },
  );
  if (decision.decision !== "allow") {
    return {
      ok: false,
      content: policyErrorContent(decision),
      data: { decision: decision.decision, reason: decision.reason },
    };
  }
  return { ok: true };
}

/** Build get_symbol_references + get_impact_subgraph tools. */
export function createCodeGraphContextTools(
  options: CodeGraphContextToolOptions = {},
): AgentToolDefinition[] {
  const getSymbolReferencesTool: AgentToolDefinition = {
    name: "get_symbol_references",
    description:
      "Find definitions and callers/importers for a symbol in one call " +
      "(Code Graph when available, heuristic import scan otherwise).",
    readOnly: true,
    parameters: {
      type: "object",
      properties: {
        symbol: {
          type: "string",
          description: "Symbol name (function, class, type, const, …)",
        },
        path: {
          type: "string",
          description: "Optional workspace-relative file that defines the symbol",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Max reference hits (default 24)",
        },
      },
      required: ["symbol"],
      additionalProperties: false,
    },
    async execute(args, ctx) {
      try {
        const symbol = asString(args.symbol)?.trim();
        if (!symbol) {
          return { ok: false, isError: true, content: "symbol is required" };
        }
        let relativePath: string | undefined;
        if (typeof args.path === "string" && args.path.trim()) {
          relativePath = assertWorkspaceRelative(args.path.trim());
        }
        const gate = policyGate(relativePath, ctx);
        if (!gate.ok) {
          return {
            ok: false,
            isError: true,
            content: gate.content,
            data: gate.data,
          };
        }
        const limit = Math.min(100, asPositiveInt(args.limit, 24));
        const result = await resolveSymbolReferences(
          {
            workspaceRoot: ctx.workspaceRoot,
            symbol,
            ...(relativePath ? { path: relativePath } : {}),
            limit,
          },
          ctx,
          options,
        );
        return {
          ok: true,
          content: JSON.stringify(result, null, 2),
          data: { result },
        };
      } catch (error) {
        return {
          ok: false,
          isError: true,
          content: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };

  const getImpactSubgraphTool: AgentToolDefinition = {
    name: "get_impact_subgraph",
    description:
      "Return the blast-radius subgraph for a file (and optional symbol): " +
      "callers, callees, importers, and impacted files in one tool call.",
    readOnly: true,
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Workspace-relative target file path",
        },
        symbolName: {
          type: "string",
          description: "Optional symbol to focus the impact overlay",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Max nodes / impact files (default 32)",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
    async execute(args, ctx) {
      try {
        const pathRaw = asString(args.path)?.trim();
        if (!pathRaw) {
          return { ok: false, isError: true, content: "path is required" };
        }
        const relativePath = assertWorkspaceRelative(pathRaw);
        const gate = policyGate(relativePath, ctx);
        if (!gate.ok) {
          return {
            ok: false,
            isError: true,
            content: gate.content,
            data: gate.data,
          };
        }
        const symbolName = asString(args.symbolName)?.trim();
        const limit = Math.min(100, asPositiveInt(args.limit, 32));
        const result = await resolveImpactSubgraph(
          {
            workspaceRoot: ctx.workspaceRoot,
            path: relativePath,
            ...(symbolName ? { symbolName } : {}),
            limit,
          },
          ctx,
          options,
        );
        return {
          ok: true,
          content: JSON.stringify(result, null, 2),
          data: { result },
        };
      } catch (error) {
        return {
          ok: false,
          isError: true,
          content: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };

  return [getSymbolReferencesTool, getImpactSubgraphTool];
}
