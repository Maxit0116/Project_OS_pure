/**
 * Path C V18 — Compact orthogonal symbol / diagnostics tool (`code_intel`).
 *
 * One tool, three actions: definition | references | diagnostics.
 * Backed by the lazy harness TypeScript Language Service (no upfront index,
 * no schema churn across turns).
 */

import {
  getOrCreateTsLanguageService,
  type TsDiagEntry,
  type TsSymbolHit,
} from "../../harness/ts-language-service.js";
import { assertWorkspaceRelative } from "../path-safety.js";
import type { AgentToolDefinition } from "../types.js";

const CODE_INTEL_ACTIONS = ["definition", "references", "diagnostics"] as const;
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

function formatHit(hit: TsSymbolHit): string {
  const name = hit.name ? ` ${hit.name}` : "";
  const kind = hit.kind ? ` (${hit.kind})` : "";
  const def = hit.isDefinition ? " [def]" : "";
  const snip = hit.snippet ? `  ${hit.snippet.trim()}` : "";
  return `${hit.file}:${hit.line}:${hit.column}${name}${kind}${def}${snip}`.trimEnd();
}

function formatDiag(entry: TsDiagEntry): string {
  return entry.text;
}

export const codeIntelTool: AgentToolDefinition = {
  name: "code_intel",
  description:
    "Lazy TS symbol intel: definition | references | diagnostics " +
    "(no full-repo index; call on demand).",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: [...CODE_INTEL_ACTIONS],
        description: "definition | references | diagnostics",
      },
      path: {
        type: "string",
        description: "Workspace-relative .ts/.tsx path (optional for diagnostics)",
      },
      line: {
        type: "number",
        description: "1-based line (required for definition/references)",
      },
      symbolOrCol: {
        type: ["string", "number"],
        description:
          "Symbol name on line, or 1-based column number (definition/references)",
      },
      column: {
        type: "number",
        description: "Alias for numeric symbolOrCol",
      },
      symbol: {
        type: "string",
        description: "Alias for string symbolOrCol",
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
          'code_intel requires action: "definition" | "references" | "diagnostics"',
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
      const payload = {
        ok: true as const,
        action,
        available: false,
        reason: service.reasonUnavailable ?? "TypeScript LanguageService unavailable",
        results: [] as string[],
      };
      return {
        ok: true,
        content: JSON.stringify(payload, null, 2),
        data: payload,
      };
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
    const symbolOrCol = parseSymbolOrCol(args);
    if (symbolOrCol === undefined) {
      return {
        ok: false,
        isError: true,
        content: `code_intel ${action} requires symbolOrCol (symbol name or column)`,
      };
    }

    const line = Math.max(1, Math.floor(args.line));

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
