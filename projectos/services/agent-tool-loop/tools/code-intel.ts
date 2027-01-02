/**
 * Path C V18 / V27 Track A — Compact orthogonal symbol / diagnostics tool
 * (`code_intel`).
 *
 * One tool, multiple actions:
 *   definition | references | diagnostics  (V18)
 *   go_to_definition | find_references | hover_signature | workspace_symbols (V27)
 *
 * Backed by the lazy harness TypeScript Language Service (no upfront index,
 * no schema churn across turns). Still opt-in on the golden tool surface.
 */

import {
  getOrCreateTsLanguageService,
  type TsDiagEntry,
  type TsHoverInfo,
  type TsSymbolHit,
  type TsWorkspaceSymbolHit,
} from "../../harness/ts-language-service.js";
import { assertWorkspaceRelative } from "../path-safety.js";
import type { AgentToolDefinition } from "../types.js";

const CODE_INTEL_ACTIONS = [
  "definition",
  "references",
  "diagnostics",
  "go_to_definition",
  "find_references",
  "hover_signature",
  "workspace_symbols",
] as const;
export type CodeIntelAction = (typeof CODE_INTEL_ACTIONS)[number];

function parseAction(value: unknown): CodeIntelAction | undefined {
  if (typeof value !== "string") return undefined;
  return (CODE_INTEL_ACTIONS as readonly string[]).includes(value)
    ? (value as CodeIntelAction)
    : undefined;
}

function parseSymbolOrCol(
  args: Record<string, unknown>,
): string | number | undefined {
  if (typeof args.column === "number" && Number.isFinite(args.column)) {
    return Math.max(1, Math.floor(args.column));
  }
  if (typeof args.symbolOrCol === "number" && Number.isFinite(args.symbolOrCol)) {
    return Math.max(1, Math.floor(args.symbolOrCol));
  }
  if (typeof args.symbolOrCol === "string" && args.symbolOrCol.length > 0) {
    return args.symbolOrCol;
  }
  if (typeof args.symbol === "string" && args.symbol.length > 0) {
    return args.symbol;
  }
  if (typeof args.col === "number" && Number.isFinite(args.col)) {
    return Math.max(1, Math.floor(args.col));
  }
  return undefined;
}

function parseColumn(args: Record<string, unknown>): number | undefined {
  const raw = parseSymbolOrCol(args);
  if (typeof raw === "number") return raw;
  return undefined;
}

function parseMaxResults(args: Record<string, unknown>): number | undefined {
  if (typeof args.maxResults === "number" && Number.isFinite(args.maxResults)) {
    return Math.max(1, Math.floor(args.maxResults));
  }
  if (typeof args.limit === "number" && Number.isFinite(args.limit)) {
    return Math.max(1, Math.floor(args.limit));
  }
  return undefined;
}

function formatHit(hit: TsSymbolHit): string {
  const name = hit.name ? ` ${hit.name}` : "";
  const kind = hit.kind ? ` (${hit.kind})` : "";
  const def = hit.isDefinition ? " [def]" : "";
  const snip = hit.snippet ? `  ${hit.snippet.trim()}` : "";
  return `${hit.file}:${hit.line}:${hit.column}${name}${kind}${def}${snip}`.trimEnd();
}

function formatWorkspaceHit(hit: TsWorkspaceSymbolHit): string {
  const container = hit.containerName ? ` in ${hit.containerName}` : "";
  const snip = hit.snippet ? `  ${hit.snippet.trim()}` : "";
  return `${hit.file}:${hit.line}:${hit.column} ${hit.name} (${hit.kind})${container}${snip}`.trimEnd();
}

function formatHover(info: TsHoverInfo): string {
  const lines = [
    `${info.file}:${info.line}:${info.column}${info.kind ? ` (${info.kind})` : ""}`,
    info.signature,
  ];
  if (info.documentation) {
    lines.push(info.documentation);
  }
  return lines.join("\n");
}

function formatDiag(entry: TsDiagEntry): string {
  return entry.text;
}

function unavailablePayload(action: CodeIntelAction, reason: string) {
  const payload = {
    ok: true as const,
    action,
    available: false,
    reason,
    results: [] as string[],
  };
  return {
    ok: true as const,
    content: JSON.stringify(payload, null, 2),
    data: payload,
  };
}

export const codeIntelTool: AgentToolDefinition = {
  name: "code_intel",
  description:
    "Lazy TS symbol intel: definition | references | diagnostics | " +
    "go_to_definition | find_references | hover_signature | workspace_symbols " +
    "(no full-repo index; call on demand).",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: [...CODE_INTEL_ACTIONS],
        description:
          "definition | references | diagnostics | go_to_definition | " +
          "find_references | hover_signature | workspace_symbols",
      },
      path: {
        type: "string",
        description:
          "Workspace-relative .ts/.tsx path (optional for diagnostics / workspace_symbols)",
      },
      line: {
        type: "number",
        description:
          "1-based line (required for definition/references/go_to_definition/find_references/hover_signature)",
      },
      symbolOrCol: {
        type: ["string", "number"],
        description:
          "Symbol name on line, or 1-based column number (definition/references); " +
          "column required for go_to_definition / find_references / hover_signature",
      },
      column: {
        type: "number",
        description: "Alias for numeric symbolOrCol (preferred for V27 position APIs)",
      },
      symbol: {
        type: "string",
        description: "Alias for string symbolOrCol",
      },
      query: {
        type: "string",
        description: "Fuzzy symbol query for workspace_symbols",
      },
      maxResults: {
        type: "number",
        description: "Cap for find_references / workspace_symbols (default 40)",
      },
      limit: {
        type: "number",
        description: "Alias for maxResults",
      },
    },
    required: ["action"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const action = parseAction(args.action);
    if (!action) {
      return {
        ok: false,
        isError: true,
        content:
          'code_intel requires action: "definition" | "references" | "diagnostics" | ' +
          '"go_to_definition" | "find_references" | "hover_signature" | "workspace_symbols"',
      };
    }

    let relativePath: string | undefined;
    if (typeof args.path === "string" && args.path.length > 0) {
      try {
        relativePath = assertWorkspaceRelative(args.path);
      } catch (error) {
        return {
          ok: false,
          isError: true,
          content: error instanceof Error ? error.message : String(error),
        };
      }
    }

    const service = getOrCreateTsLanguageService(ctx.workspaceRoot);
    if (!service.available) {
      return unavailablePayload(
        action,
        service.reasonUnavailable ?? "TypeScript LanguageService unavailable",
      );
    }

    if (action === "diagnostics") {
      const entries = service.diagnostics(relativePath);
      const lines = entries.map(formatDiag);
      const payload = {
        ok: true as const,
        action,
        available: true,
        path: relativePath,
        count: lines.length,
        results: lines,
      };
      return {
        ok: true,
        content:
          lines.length === 0
            ? JSON.stringify(payload, null, 2)
            : `${JSON.stringify({ ...payload, results: undefined }, null, 2)}\n${lines.join("\n")}`,
        data: payload,
      };
    }

    if (action === "workspace_symbols") {
      const query =
        typeof args.query === "string" && args.query.trim().length > 0
          ? args.query.trim()
          : typeof args.symbol === "string" && args.symbol.trim().length > 0
            ? args.symbol.trim()
            : typeof args.symbolOrCol === "string" && args.symbolOrCol.trim().length > 0
              ? args.symbolOrCol.trim()
              : undefined;
      if (!query) {
        return {
          ok: false,
          isError: true,
          content: 'code_intel workspace_symbols requires query (or symbol)',
        };
      }
      const maxResults = parseMaxResults(args);
      const hits = service.workspaceSymbols(
        query,
        maxResults !== undefined ? { maxResults } : undefined,
      );
      const results = hits.map(formatWorkspaceHit);
      const payload = {
        ok: true as const,
        action,
        available: true,
        query,
        count: results.length,
        results,
        hits,
      };
      return {
        ok: true,
        content:
          results.length === 0
            ? "No workspace symbols found"
            : results.join("\n"),
        data: payload,
      };
    }

    if (!relativePath) {
      return {
        ok: false,
        isError: true,
        content: `code_intel ${action} requires path`,
      };
    }
    if (typeof args.line !== "number" || !Number.isFinite(args.line)) {
      return {
        ok: false,
        isError: true,
        content: `code_intel ${action} requires 1-based line`,
      };
    }
    const line = Math.max(1, Math.floor(args.line));

    // V27 position APIs require a numeric column.
    if (
      action === "go_to_definition" ||
      action === "find_references" ||
      action === "hover_signature"
    ) {
      const column = parseColumn(args);
      if (column === undefined) {
        return {
          ok: false,
          isError: true,
          content: `code_intel ${action} requires 1-based column (or numeric symbolOrCol)`,
        };
      }

      if (action === "go_to_definition") {
        const hit = service.goToDefinition(relativePath, line, column);
        const results = hit ? [formatHit(hit)] : [];
        const payload = {
          ok: true as const,
          action,
          available: true,
          path: relativePath,
          line,
          column,
          count: results.length,
          results,
          ...(hit ? { hit } : {}),
        };
        return {
          ok: true,
          content:
            results.length === 0 ? "No definition found" : results.join("\n"),
          data: payload,
        };
      }

      if (action === "hover_signature") {
        const info = service.hoverSignature(relativePath, line, column);
        const results = info ? [formatHover(info)] : [];
        const payload = {
          ok: true as const,
          action,
          available: true,
          path: relativePath,
          line,
          column,
          count: results.length,
          results,
          ...(info ? { hover: info } : {}),
        };
        return {
          ok: true,
          content:
            results.length === 0 ? "No hover info found" : results.join("\n"),
          data: payload,
        };
      }

      // find_references
      const maxResults = parseMaxResults(args);
      const hits = service.findReferences(
        relativePath,
        line,
        column,
        maxResults !== undefined ? { maxResults } : undefined,
      );
      const results = hits.map(formatHit);
      const payload = {
        ok: true as const,
        action,
        available: true,
        path: relativePath,
        line,
        column,
        count: results.length,
        results,
        hits,
      };
      return {
        ok: true,
        content:
          results.length === 0 ? "No references found" : results.join("\n"),
        data: payload,
      };
    }

    const symbolOrCol = parseSymbolOrCol(args);
    if (symbolOrCol === undefined) {
      return {
        ok: false,
        isError: true,
        content: `code_intel ${action} requires symbolOrCol (symbol name or column)`,
      };
    }

    if (action === "definition") {
      const hit = service.definition(relativePath, line, symbolOrCol);
      const results = hit ? [formatHit(hit)] : [];
      const payload = {
        ok: true as const,
        action,
        available: true,
        path: relativePath,
        line,
        symbolOrCol,
        count: results.length,
        results,
        ...(hit ? { hit } : {}),
      };
      return {
        ok: true,
        content:
          results.length === 0
            ? "No definition found"
            : results.join("\n"),
        data: payload,
      };
    }

    const hits = service.references(relativePath, line, symbolOrCol);
    const results = hits.map(formatHit);
    const payload = {
      ok: true as const,
      action,
      available: true,
      path: relativePath,
      line,
      symbolOrCol,
      count: results.length,
      results,
      hits,
    };
    return {
      ok: true,
      content:
        results.length === 0
          ? "No references found"
          : results.join("\n"),
      data: payload,
    };
  },
};
