/**
 * V5-2 AgentToolLoop tools backed by TypeScriptSymbolBridge.
 *
 * Bounded output so large reference/diagnostic lists never blow the context
 * window. Graceful empty payloads when the workspace has no tsconfig.json or
 * the target is not a TypeScript file.
 */

import type { AgentToolDefinition, AgentToolExecutionContext, LspDiagnostic } from "../types.js";
import { assertWorkspaceRelative } from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import {
  createTypeScriptSymbolBridge,
  type BridgeDiagnostic,
  type DefinitionResult,
  type ReferenceResult,
  type TypeScriptSymbolBridge,
} from "./typescript-symbol-bridge.js";

const MAX_REFERENCES = 40;
const MAX_DIAGNOSTICS = 80;
const MAX_SNIPPET_CHARS = 200;
const MAX_OUTPUT_CHARS = 16_000;

/** Weak cache so a loop reuses one LanguageService per workspace root. */
const bridgeCache = new Map<string, TypeScriptSymbolBridge>();

export function getOrCreateTypeScriptBridge(
  workspaceRoot: string,
): TypeScriptSymbolBridge {
  const existing = bridgeCache.get(workspaceRoot);
  if (existing && !existing.disposed) return existing;
  const bridge = createTypeScriptSymbolBridge(workspaceRoot);
  bridgeCache.set(workspaceRoot, bridge);
  return bridge;
}

export function disposeTypeScriptBridge(workspaceRoot: string): void {
  const existing = bridgeCache.get(workspaceRoot);
  if (!existing) return;
  existing.dispose();
  bridgeCache.delete(workspaceRoot);
}

/** Test helper — clear the process-wide bridge cache. */
export function clearTypeScriptBridgeCache(): void {
  for (const bridge of bridgeCache.values()) {
    bridge.dispose();
  }
  bridgeCache.clear();
}

function resolveBridge(ctx: AgentToolExecutionContext): TypeScriptSymbolBridge {
  if (ctx.typescriptBridge) return ctx.typescriptBridge;
  return getOrCreateTypeScriptBridge(ctx.workspaceRoot);
}

function truncateJson(payload: unknown): {
  content: string;
  truncated: boolean;
} {
  const pretty = JSON.stringify(payload, null, 2);
  if (pretty.length <= MAX_OUTPUT_CHARS) {
    return { content: pretty, truncated: false };
  }
  return {
    content: `${pretty.slice(0, MAX_OUTPUT_CHARS)}\n…[truncated]`,
    truncated: true,
  };
}

function allowRead(
  path: string,
  ctx: AgentToolExecutionContext,
): { ok: true } | { ok: false; content: string; data: Record<string, unknown> } {
  const decision = evaluateCodingToolCall(
    { tool: "get_context", path },
    ctx.policy,
    { rules: ctx.permissionRules },
  );
  if (decision.decision !== "allow") {
    return {
      ok: false,
      content: policyErrorContent(decision),
      data: { decision: decision.decision, reason: decision.reason, path },
    };
  }
  return { ok: true };
}

function parsePathArg(raw: unknown): string | { error: string } {
  if (typeof raw !== "string" || !raw.trim()) {
    return { error: "path must be a non-empty workspace-relative string" };
  }
  try {
    return assertWorkspaceRelative(raw);
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function parseLineCol(
  args: Record<string, unknown>,
): { line: number; column: number } | { error: string } {
  const line =
    typeof args.line === "number" && Number.isInteger(args.line) ? args.line : NaN;
  const column =
    typeof args.column === "number" && Number.isInteger(args.column)
      ? args.column
      : typeof args.col === "number" && Number.isInteger(args.col)
        ? args.col
        : NaN;
  if (!Number.isInteger(line) || line < 1) {
    return { error: "line must be a 1-based integer >= 1" };
  }
  if (!Number.isInteger(column) || column < 1) {
    return { error: "column/col must be a 1-based integer >= 1" };
  }
  return { line, column };
}

function clipSnippet(snippet: string): string {
  if (snippet.length <= MAX_SNIPPET_CHARS) return snippet;
  return `${snippet.slice(0, MAX_SNIPPET_CHARS)}…`;
}

function unavailablePayload(bridge: TypeScriptSymbolBridge): Record<string, unknown> {
  return {
    available: false,
    reason:
      bridge.reasonUnavailable ??
      "TypeScript LanguageService is not available for this workspace",
  };
}

function bridgeDiagnosticToLsp(item: BridgeDiagnostic): LspDiagnostic {
  return {
    path: item.path,
    line: item.line,
    column: item.column,
    severity: item.severity,
    message: item.message,
    source: item.source,
    code: item.code,
  };
}

export const lspDefinitionTool: AgentToolDefinition = {
  name: "lsp_definition",
  description:
    "Go-to-definition via in-process TypeScript LanguageService. " +
    "Pass path+line+column, or symbolName for workspace symbol lookup. " +
    "Returns exact file, line, and signature. Empty when no tsconfig / non-TS.",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      path: {
        type: "string",
        description: "Workspace-relative file (required with line/column)",
      },
      line: {
        type: "integer",
        minimum: 1,
        description: "1-based line number",
      },
      column: {
        type: "integer",
        minimum: 1,
        description: "1-based column number",
      },
      col: {
        type: "integer",
        minimum: 1,
        description: "Alias for column",
      },
      symbolName: {
        type: "string",
        description:
          "Optional symbol name for workspace-wide definition lookup (NavigateTo)",
      },
    },
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const bridge = resolveBridge(ctx);
    if (!bridge.available) {
      const payload = unavailablePayload(bridge);
      return { ok: true, content: JSON.stringify(payload, null, 2), data: payload };
    }

    const symbolName =
      typeof args.symbolName === "string" ? args.symbolName.trim() : "";

    let definition: DefinitionResult | null = null;

    if (symbolName && typeof args.path !== "string") {
      definition = bridge.getDefinitionBySymbol(symbolName);
    } else {
      const pathResult = parsePathArg(args.path);
      if (typeof pathResult === "object" && "error" in pathResult) {
        // Fall back to symbol-only lookup when path is missing but symbol given.
        if (symbolName) {
          definition = bridge.getDefinitionBySymbol(symbolName);
        } else {
          return { ok: false, isError: true, content: pathResult.error };
        }
      } else {
        const relativePath = pathResult as string;
        const allowed = allowRead(relativePath, ctx);
        if (!allowed.ok) {
          return {
            ok: false,
            isError: true,
            content: allowed.content,
            data: allowed.data,
          };
        }
        const loc = parseLineCol(args);
        if ("error" in loc) {
          if (symbolName) {
            definition = bridge.getDefinitionBySymbol(symbolName);
          } else {
            return { ok: false, isError: true, content: loc.error };
          }
        } else {
          definition = bridge.getDefinition(relativePath, loc.line, loc.column);
          if (!definition && symbolName) {
            definition = bridge.getDefinitionBySymbol(symbolName);
          }
        }
      }
    }

    const payload = {
      available: true,
      found: definition !== null,
      definition,
    };
    const { content } = truncateJson(payload);
    return {
      ok: true,
      content,
      data: payload as unknown as Record<string, unknown>,
    };
  },
};

export const lspReferencesTool: AgentToolDefinition = {
  name: "lsp_references",
  description:
    "Find all TypeScript references / call sites for the symbol at path:line:column. " +
    "Returns workspace-relative locations with surrounding line snippets. " +
    "Results are capped to keep the context window bounded.",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Workspace-relative file" },
      line: { type: "integer", minimum: 1, description: "1-based line" },
      column: { type: "integer", minimum: 1, description: "1-based column" },
      col: { type: "integer", minimum: 1, description: "Alias for column" },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: MAX_REFERENCES,
        description: `Max references to return (default ${MAX_REFERENCES})`,
      },
    },
    required: ["path", "line"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const bridge = resolveBridge(ctx);
    if (!bridge.available) {
      const payload = {
        ...unavailablePayload(bridge),
        count: 0,
        references: [] as ReferenceResult[],
      };
      return { ok: true, content: JSON.stringify(payload, null, 2), data: payload };
    }

    const pathResult = parsePathArg(args.path);
    if (typeof pathResult === "object" && "error" in pathResult) {
      return { ok: false, isError: true, content: pathResult.error };
    }
    const relativePath = pathResult as string;
    const allowed = allowRead(relativePath, ctx);
    if (!allowed.ok) {
      return {
        ok: false,
        isError: true,
        content: allowed.content,
        data: allowed.data,
      };
    }

    const loc = parseLineCol(args);
    if ("error" in loc) {
      return { ok: false, isError: true, content: loc.error };
    }

    const limitRaw =
      typeof args.limit === "number" && Number.isInteger(args.limit)
        ? args.limit
        : MAX_REFERENCES;
    const limit = Math.min(Math.max(1, limitRaw), MAX_REFERENCES);

    const all = bridge.findReferences(relativePath, loc.line, loc.column);
    const capped = all.slice(0, limit).map((ref) => ({
      ...ref,
      snippet: clipSnippet(ref.snippet),
    }));
    const payload = {
      available: true,
      count: capped.length,
      total: all.length,
      truncated: all.length > capped.length,
      references: capped,
    };
    const { content } = truncateJson(payload);
    return {
      ok: true,
      content,
      data: payload as unknown as Record<string, unknown>,
    };
  },
};

export const lspTypeInfoTool: AgentToolDefinition = {
  name: "lsp_type_info",
  description:
    "Hover / quick-info at path:line:column — resolved TypeScript type and JSDoc. " +
    "Useful before edits to confirm symbol types. Graceful empty when unavailable.",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      path: { type: "string" },
      line: { type: "integer", minimum: 1 },
      column: { type: "integer", minimum: 1 },
      col: { type: "integer", minimum: 1 },
    },
    required: ["path", "line"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const bridge = resolveBridge(ctx);
    if (!bridge.available) {
      const payload = unavailablePayload(bridge);
      return { ok: true, content: JSON.stringify(payload, null, 2), data: payload };
    }

    const pathResult = parsePathArg(args.path);
    if (typeof pathResult === "object" && "error" in pathResult) {
      return { ok: false, isError: true, content: pathResult.error };
    }
    const relativePath = pathResult as string;
    const allowed = allowRead(relativePath, ctx);
    if (!allowed.ok) {
      return {
        ok: false,
        isError: true,
        content: allowed.content,
        data: allowed.data,
      };
    }
    const loc = parseLineCol(args);
    if ("error" in loc) {
      return { ok: false, isError: true, content: loc.error };
    }

    const info = bridge.getTypeInfo(relativePath, loc.line, loc.column);
    const payload = {
      available: true,
      found: info !== null,
      typeInfo: info,
    };
    const { content } = truncateJson(payload);
    return {
      ok: true,
      content,
      data: payload as unknown as Record<string, unknown>,
    };
  },
};

/**
 * Bridge-backed diagnostics used when no injectable LspDiagnosticsProvider
 * is configured on the AgentToolLoop run.
 */
export async function getBridgeDiagnostics(input: {
  workspaceRoot: string;
  paths?: readonly string[];
  bridge?: TypeScriptSymbolBridge;
  signal?: AbortSignal;
}): Promise<readonly LspDiagnostic[]> {
  if (input.signal?.aborted) {
    throw new Error("Aborted");
  }
  const bridge =
    input.bridge ?? getOrCreateTypeScriptBridge(input.workspaceRoot);
  if (!bridge.available) return [];
  const diagnostics = bridge.getFileDiagnostics(input.paths);
  return diagnostics.slice(0, MAX_DIAGNOSTICS).map(bridgeDiagnosticToLsp);
}

export { MAX_REFERENCES, MAX_DIAGNOSTICS, MAX_OUTPUT_CHARS };
