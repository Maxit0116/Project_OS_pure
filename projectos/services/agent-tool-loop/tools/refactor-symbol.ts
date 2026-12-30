import {
  renameSymbolAcrossFiles,
  updateImportsInFile,
  type ImportRewriteSpec,
  type ImportUpdateSpec,
} from "../ast-refactor.js";
import { assertWorkspaceRelative } from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";

function parseImportUpdates(
  value: unknown,
  label: string,
): { ok: true; specs: ImportUpdateSpec[] } | { ok: false; error: string } {
  if (value === undefined) return { ok: true, specs: [] };
  if (!Array.isArray(value)) {
    return { ok: false, error: `${label} must be an array` };
  }
  const specs: ImportUpdateSpec[] = [];
  for (const [index, item] of value.entries()) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: `${label}[${index}] must be an object` };
    }
    const record = item as Record<string, unknown>;
    if (typeof record.module !== "string" || !Array.isArray(record.names)) {
      return {
        ok: false,
        error: `${label}[${index}] requires module:string and names:string[]`,
      };
    }
    if (!record.names.every((name) => typeof name === "string")) {
      return { ok: false, error: `${label}[${index}].names must be strings` };
    }
    specs.push({
      module: record.module,
      names: record.names as string[],
    });
  }
  return { ok: true, specs };
}

function parseRewrites(
  value: unknown,
): { ok: true; specs: ImportRewriteSpec[] } | { ok: false; error: string } {
  if (value === undefined) return { ok: true, specs: [] };
  if (!Array.isArray(value)) {
    return { ok: false, error: "rewrite must be an array" };
  }
  const specs: ImportRewriteSpec[] = [];
  for (const [index, item] of value.entries()) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: `rewrite[${index}] must be an object` };
    }
    const record = item as Record<string, unknown>;
    if (typeof record.from !== "string" || typeof record.to !== "string") {
      return {
        ok: false,
        error: `rewrite[${index}] requires from:string and to:string`,
      };
    }
    specs.push({ from: record.from, to: record.to });
  }
  return { ok: true, specs };
}

/**
 * AST-aware TypeScript/JS symbol refactoring tool.
 *
 * Operations:
 * - rename_symbol: rename declarations/imports/exports/references across a
 *   scoped file set without touching strings, comments, or property names.
 * - update_imports: add/remove/rewrite named imports without duplicating.
 *
 * Both commit through the atomic multi-file transaction layer.
 */
export const refactorSymbolTool: AgentToolDefinition = {
  name: "refactor_symbol",
  description:
    "AST-aware TypeScript/JS refactoring. operation=rename_symbol renames a " +
    "symbol across a scoped file set (declarations, imports, exports, references) " +
    "without touching strings/comments or unrelated property names. " +
    "operation=update_imports adds/removes/rewrites named imports cleanly. " +
    "All changes commit atomically (rollback on any failure).",
  readOnly: false,
  parameters: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: ["rename_symbol", "update_imports"],
        description: "Refactor operation to perform",
      },
      old_name: {
        type: "string",
        description: "Current symbol name (rename_symbol)",
      },
      new_name: {
        type: "string",
        description: "Replacement symbol name (rename_symbol)",
      },
      files: {
        type: "array",
        items: { type: "string" },
        description: "Scoped workspace-relative files for rename_symbol",
      },
      path: {
        type: "string",
        description: "Target file for update_imports",
      },
      add: {
        type: "array",
        description: "Named imports to add: [{ module, names[] }]",
        items: {
          type: "object",
          properties: {
            module: { type: "string" },
            names: { type: "array", items: { type: "string" } },
          },
          required: ["module", "names"],
          additionalProperties: false,
        },
      },
      remove: {
        type: "array",
        description: "Named imports to remove: [{ module, names[] }]",
        items: {
          type: "object",
          properties: {
            module: { type: "string" },
            names: { type: "array", items: { type: "string" } },
          },
          required: ["module", "names"],
          additionalProperties: false,
        },
      },
      rewrite: {
        type: "array",
        description: "Rewrite module specifiers: [{ from, to }]",
        items: {
          type: "object",
          properties: {
            from: { type: "string" },
            to: { type: "string" },
          },
          required: ["from", "to"],
          additionalProperties: false,
        },
      },
      check_syntax: {
        type: "boolean",
        description: "Reject results that introduce parse errors (default false)",
      },
    },
    required: ["operation"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const operation = args.operation;
    if (operation !== "rename_symbol" && operation !== "update_imports") {
      return {
        ok: false,
        isError: true,
        content: "operation must be 'rename_symbol' or 'update_imports'",
      };
    }

    if (operation === "rename_symbol") {
      if (typeof args.old_name !== "string" || typeof args.new_name !== "string") {
        return {
          ok: false,
          isError: true,
          content: "rename_symbol requires old_name and new_name strings",
        };
      }
      if (!Array.isArray(args.files) || args.files.length === 0) {
        return {
          ok: false,
          isError: true,
          content: "rename_symbol requires a non-empty files[] scope",
        };
      }
      if (!args.files.every((f) => typeof f === "string")) {
        return {
          ok: false,
          isError: true,
          content: "files[] entries must be strings",
        };
      }

      const paths: string[] = [];
      for (const raw of args.files as string[]) {
        try {
          paths.push(assertWorkspaceRelative(raw));
        } catch (error) {
          return {
            ok: false,
            isError: true,
            content: error instanceof Error ? error.message : String(error),
          };
        }
      }

      const decision = evaluateCodingToolCall(
        { tool: "apply_diff", paths },
        ctx.policy,
        { rules: ctx.permissionRules },
      );
      if (decision.decision !== "allow") {
        return {
          ok: false,
          isError: true,
          content: policyErrorContent(decision),
          data: { decision: decision.decision, reason: decision.reason },
        };
      }

      const result = await renameSymbolAcrossFiles({
        workspaceRoot: ctx.workspaceRoot,
        projectId: ctx.projectId,
        runId: ctx.runId,
        nodeId: ctx.nodeId,
        projectOSRoot: ctx.projectOSRoot,
        oldName: args.old_name,
        newName: args.new_name,
        files: paths,
        ...(args.check_syntax === true ? { checkSyntax: true } : {}),
      });

      return {
        ok: result.ok,
        isError: result.isError,
        content: result.content,
        ...(result.data ? { data: result.data } : {}),
        ...(result.fileDiffs ? { fileDiffs: result.fileDiffs } : {}),
      };
    }

    // update_imports
    if (typeof args.path !== "string") {
      return {
        ok: false,
        isError: true,
        content: "update_imports requires path",
      };
    }
    let relativePath: string;
    try {
      relativePath = assertWorkspaceRelative(args.path);
    } catch (error) {
      return {
        ok: false,
        isError: true,
        content: error instanceof Error ? error.message : String(error),
      };
    }

    const decision = evaluateCodingToolCall(
      { tool: "apply_diff", path: relativePath },
      ctx.policy,
      { rules: ctx.permissionRules },
    );
    if (decision.decision !== "allow") {
      return {
        ok: false,
        isError: true,
        content: policyErrorContent(decision),
        data: { decision: decision.decision, reason: decision.reason },
      };
    }

    const add = parseImportUpdates(args.add, "add");
    if (!add.ok) return { ok: false, isError: true, content: add.error };
    const remove = parseImportUpdates(args.remove, "remove");
    if (!remove.ok) return { ok: false, isError: true, content: remove.error };
    const rewrite = parseRewrites(args.rewrite);
    if (!rewrite.ok) return { ok: false, isError: true, content: rewrite.error };

    const result = await updateImportsInFile({
      workspaceRoot: ctx.workspaceRoot,
      projectId: ctx.projectId,
      runId: ctx.runId,
      nodeId: ctx.nodeId,
      projectOSRoot: ctx.projectOSRoot,
      path: relativePath,
      ...(add.specs.length > 0 ? { add: add.specs } : {}),
      ...(remove.specs.length > 0 ? { remove: remove.specs } : {}),
      ...(rewrite.specs.length > 0 ? { rewrite: rewrite.specs } : {}),
      ...(args.check_syntax === true ? { checkSyntax: true } : {}),
    });

    return {
      ok: result.ok,
      isError: result.isError,
      content: result.content,
      ...(result.data ? { data: result.data } : {}),
      ...(result.fileDiffs ? { fileDiffs: result.fileDiffs } : {}),
    };
  },
};
