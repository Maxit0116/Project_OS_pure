/**
 * TypeScript/JS AST-aware symbol refactoring helpers (V5-1).
 *
 * Uses the TypeScript compiler API (createSourceFile + transform) — not regex —
 * so strings/comments and unrelated identifiers stay untouched.
 * All mutations commit through the multi-file transactional apply path.
 */

import ts from "typescript";

import {
  applyMultiFileTransaction,
  type MultiFileEditSpec,
  type MultiFileTransactionResult,
} from "./multi-file-transaction.js";
import { assertWorkspaceRelative, resolveWorkspaceFile } from "./path-safety.js";
import { existsSync, readFileSync } from "node:fs";

export interface RenameSymbolInput {
  workspaceRoot: string;
  projectId: string;
  runId: string;
  nodeId: string;
  projectOSRoot: string;
  oldName: string;
  newName: string;
  /** Scoped workspace-relative files to rewrite. */
  files: readonly string[];
  checkSyntax?: boolean;
}

export interface ImportUpdateSpec {
  /** Module specifier (e.g. "./foo" or "react"). */
  module: string;
  /** Named imports to add or remove. */
  names: readonly string[];
}

export interface ImportRewriteSpec {
  from: string;
  to: string;
}

export interface UpdateImportsInput {
  workspaceRoot: string;
  projectId: string;
  runId: string;
  nodeId: string;
  projectOSRoot: string;
  path: string;
  add?: readonly ImportUpdateSpec[];
  remove?: readonly ImportUpdateSpec[];
  rewrite?: readonly ImportRewriteSpec[];
  checkSyntax?: boolean;
}

function scriptKindForPath(path: string): ts.ScriptKind {
  if (path.endsWith(".tsx") || path.endsWith(".jsx")) return ts.ScriptKind.TSX;
  if (path.endsWith(".js") || path.endsWith(".mjs") || path.endsWith(".cjs")) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

function isValidIdentifier(name: string): boolean {
  if (!name || !/^[$A-Z_a-z][$0-9A-Z_a-z]*$/u.test(name)) return false;
  // Reserved words that cannot be bare identifiers in all positions —
  // still allow common ones used as property/type names via AST rename.
  return true;
}

function printSourceFile(sourceFile: ts.SourceFile): string {
  const printer = ts.createPrinter({
    newLine: ts.NewLineKind.LineFeed,
    removeComments: false,
  });
  return printer.printFile(sourceFile);
}

/**
 * Decide whether an Identifier node is a renameable symbol reference
 * (declaration, import/export binding, or value/type reference) vs a
 * property name / label / string-like context that must stay untouched.
 */
export function shouldRenameIdentifier(
  node: ts.Identifier,
  oldName: string,
): boolean {
  if (node.text !== oldName) return false;
  const parent = node.parent;
  if (!parent) return true;

  // Property access: obj.oldName — do not rename the property name side.
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
    return false;
  }

  // Object literal property assignment key: { oldName: 1 } — skip; shorthand is kept.
  if (ts.isPropertyAssignment(parent) && parent.name === node) {
    return false;
  }

  // Method / accessor / get/set names in object/class: skip property-like names
  // unless they are the declaration we intend — for symbol rename of functions/classes
  // we DO want MethodDeclaration.name when it's a class/object method declaration.
  // Treat ClassElement names as renameable (declaration), but object method names as
  // property-like (skip) unless shorthand-related.
  if (ts.isMethodDeclaration(parent) && parent.name === node) {
    // Class methods are declarations of the symbol; object literal methods are properties.
    const grand = parent.parent;
    if (ts.isClassDeclaration(grand) || ts.isClassExpression(grand)) return true;
    return false;
  }
  if (
    (ts.isGetAccessorDeclaration(parent) || ts.isSetAccessorDeclaration(parent)) &&
    parent.name === node
  ) {
    const grand = parent.parent;
    if (ts.isClassDeclaration(grand) || ts.isClassExpression(grand)) return true;
    return false;
  }
  if (ts.isPropertyDeclaration(parent) && parent.name === node) {
    return true; // class field declaration
  }
  if (ts.isEnumMember(parent) && parent.name === node) {
    return true;
  }

  // Labels
  if (ts.isLabeledStatement(parent) && parent.label === node) return false;
  if (ts.isBreakOrContinueStatement(parent) && parent.label === node) return false;

  // Jsx attribute name
  if (ts.isJsxAttribute(parent) && parent.name === node) return false;

  // Import/export module specifier is a string literal — not an Identifier.

  // Shorthand property { oldName } — the name IS a reference; rename it.
  // BindingElement propertyName vs name is handled by AST structure.

  // QualifiedName right side (namespace.Type) — Type is a symbol; rename.
  // Left side of QualifiedName is also an identifier reference; rename.

  return true;
}

/**
 * Rename all AST identifiers matching `oldName` → `newName` in one source file.
 * Does not touch string literals or comments (printer preserves trivia via transform).
 */
export function renameSymbolInSource(
  path: string,
  source: string,
  oldName: string,
  newName: string,
): { ok: true; next: string; renameCount: number } | { ok: false; error: string } {
  if (oldName === newName) {
    return { ok: false, error: "oldName and newName must differ" };
  }
  if (!isValidIdentifier(oldName) || !isValidIdentifier(newName)) {
    return {
      ok: false,
      error: "oldName and newName must be valid JavaScript identifiers",
    };
  }

  const sourceFile = ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKindForPath(path),
  );

  // Collect identifier spans via AST walk, then splice text to preserve formatting.
  const replacements: Array<{ start: number; end: number }> = [];
  const collect = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node)) {
      collect(node.expression);
      // Skip the property name identifier after `.`.
      return;
    }
    if (ts.isIdentifier(node) && shouldRenameIdentifier(node, oldName)) {
      replacements.push({ start: node.getStart(sourceFile), end: node.getEnd() });
      return;
    }
    ts.forEachChild(node, collect);
  };
  collect(sourceFile);

  if (replacements.length === 0) {
    return { ok: true, next: source, renameCount: 0 };
  }

  replacements.sort((a, b) => b.start - a.start);
  let next = source;
  for (const range of replacements) {
    next = next.slice(0, range.start) + newName + next.slice(range.end);
  }
  return { ok: true, next, renameCount: replacements.length };
}

function readWorkspaceFile(workspaceRoot: string, relativePath: string): string {
  const abs = resolveWorkspaceFile(workspaceRoot, relativePath);
  if (!existsSync(abs)) {
    throw new Error(`File not found: '${relativePath}'`);
  }
  return readFileSync(abs, "utf8");
}

export async function renameSymbolAcrossFiles(
  input: RenameSymbolInput,
): Promise<MultiFileTransactionResult & { renameCounts?: Record<string, number> }> {
  if (!input.files || input.files.length === 0) {
    return {
      ok: false,
      isError: true,
      content: "rename_symbol requires a non-empty files[] scope",
    };
  }
  if (!isValidIdentifier(input.oldName) || !isValidIdentifier(input.newName)) {
    return {
      ok: false,
      isError: true,
      content: "oldName and newName must be valid JavaScript identifiers",
    };
  }
  if (input.oldName === input.newName) {
    return {
      ok: false,
      isError: true,
      content: "oldName and newName must differ",
    };
  }

  const edits: MultiFileEditSpec[] = [];
  const renameCounts: Record<string, number> = {};

  for (const rawPath of input.files) {
    let relativePath: string;
    try {
      relativePath = assertWorkspaceRelative(rawPath);
    } catch (error) {
      return {
        ok: false,
        isError: true,
        content: error instanceof Error ? error.message : String(error),
      };
    }
    let source: string;
    try {
      source = readWorkspaceFile(input.workspaceRoot, relativePath);
    } catch (error) {
      return {
        ok: false,
        isError: true,
        content: error instanceof Error ? error.message : String(error),
      };
    }
    const result = renameSymbolInSource(
      relativePath,
      source,
      input.oldName,
      input.newName,
    );
    if (!result.ok) {
      return { ok: false, isError: true, content: result.error };
    }
    renameCounts[relativePath] = result.renameCount;
    if (result.renameCount > 0 && result.next !== source) {
      edits.push({ path: relativePath, contents: result.next });
    }
  }

  if (edits.length === 0) {
    return {
      ok: true,
      content: JSON.stringify({
        ok: true,
        changed: false,
        operation: "rename_symbol",
        oldName: input.oldName,
        newName: input.newName,
        renameCounts,
        message: "No matching symbols found in scoped files",
      }),
      data: { changed: false, renameCounts },
      renameCounts,
    };
  }

  const commit = await applyMultiFileTransaction({
    workspaceRoot: input.workspaceRoot,
    projectId: input.projectId,
    runId: input.runId,
    nodeId: input.nodeId,
    projectOSRoot: input.projectOSRoot,
    edits,
    ...(input.checkSyntax === true ? { checkSyntax: true } : {}),
  });

  if (!commit.ok) return { ...commit, renameCounts };

  const summary = {
    ok: true,
    changed: true,
    operation: "rename_symbol",
    oldName: input.oldName,
    newName: input.newName,
    renameCounts,
    filesChanged: edits.map((e) => e.path),
    backupId: commit.backupId,
  };
  return {
    ...commit,
    content: JSON.stringify(summary, null, 2),
    data: summary,
    renameCounts,
  };
}

function namedImportElements(
  names: readonly string[],
): ts.ImportSpecifier[] {
  return names.map((name) =>
    ts.factory.createImportSpecifier(
      false,
      undefined,
      ts.factory.createIdentifier(name),
    ),
  );
}

/**
 * Apply add / remove / rewrite import updates to one TypeScript/JS source.
 * Preserves existing imports; never duplicates named bindings for the same module.
 */
export function updateImportsInSource(
  path: string,
  source: string,
  options: {
    add?: readonly ImportUpdateSpec[];
    remove?: readonly ImportUpdateSpec[];
    rewrite?: readonly ImportRewriteSpec[];
  },
): { ok: true; next: string; changed: boolean } | { ok: false; error: string } {
  const add = options.add ?? [];
  const remove = options.remove ?? [];
  const rewrite = options.rewrite ?? [];
  if (add.length === 0 && remove.length === 0 && rewrite.length === 0) {
    return { ok: false, error: "update_imports requires add, remove, and/or rewrite" };
  }

  for (const spec of [...add, ...remove]) {
    if (!spec.module || spec.names.length === 0) {
      return { ok: false, error: "Each add/remove entry needs module + non-empty names[]" };
    }
    for (const name of spec.names) {
      if (!isValidIdentifier(name)) {
        return { ok: false, error: `Invalid import name '${name}'` };
      }
    }
  }
  for (const spec of rewrite) {
    if (!spec.from || !spec.to) {
      return { ok: false, error: "Each rewrite entry needs from + to module specifiers" };
    }
  }

  const sourceFile = ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKindForPath(path),
  );

  const removeMap = new Map<string, Set<string>>();
  for (const spec of remove) {
    const set = removeMap.get(spec.module) ?? new Set<string>();
    for (const name of spec.names) set.add(name);
    removeMap.set(spec.module, set);
  }

  const addMap = new Map<string, Set<string>>();
  for (const spec of add) {
    const set = addMap.get(spec.module) ?? new Set<string>();
    for (const name of spec.names) set.add(name);
    addMap.set(spec.module, set);
  }

  const rewriteMap = new Map<string, string>();
  for (const spec of rewrite) rewriteMap.set(spec.from, spec.to);

  const usedAddModules = new Set<string>();
  let changed = false;

  const newStatements: ts.Statement[] = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      newStatements.push(statement);
      continue;
    }

    const originalModule = statement.moduleSpecifier.text;
    let moduleText = originalModule;
    if (rewriteMap.has(moduleText)) {
      moduleText = rewriteMap.get(moduleText)!;
      changed = true;
    }

    const removeNames =
      removeMap.get(moduleText) ?? removeMap.get(originalModule);
    const addNames = addMap.get(moduleText) ?? addMap.get(originalModule);

    let clause = statement.importClause;
    if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      let elements = [...clause.namedBindings.elements];
      if (removeNames && removeNames.size > 0) {
        const before = elements.length;
        elements = elements.filter((el) => {
          const imported = el.propertyName?.text ?? el.name.text;
          return !removeNames.has(imported) && !removeNames.has(el.name.text);
        });
        if (elements.length !== before) changed = true;
      }
      if (addNames && addNames.size > 0) {
        usedAddModules.add(moduleText);
        usedAddModules.add(originalModule);
        const existing = new Set(
          elements.map((el) => el.propertyName?.text ?? el.name.text),
        );
        for (const name of addNames) {
          if (existing.has(name)) continue;
          elements.push(
            ts.factory.createImportSpecifier(
              false,
              undefined,
              ts.factory.createIdentifier(name),
            ),
          );
          existing.add(name);
          changed = true;
        }
      }

      if (elements.length === 0 && !clause.name && !clause.isTypeOnly) {
        // Drop empty named-import declaration (keep default-only imports).
        if (!clause.name) {
          changed = true;
          continue;
        }
      }

      clause = ts.factory.updateImportClause(
        clause,
        clause.isTypeOnly,
        clause.name,
        elements.length > 0
          ? ts.factory.createNamedImports(elements)
          : clause.name
            ? undefined
            : ts.factory.createNamedImports(elements),
      );
    } else if (addNames && addNames.size > 0 && !clause?.namedBindings) {
      usedAddModules.add(moduleText);
      usedAddModules.add(originalModule);
      const names = [...addNames];
      const named = ts.factory.createNamedImports(namedImportElements(names));
      clause = clause
        ? ts.factory.updateImportClause(clause, clause.isTypeOnly, clause.name, named)
        : ts.factory.createImportClause(false, undefined, named);
      changed = true;
    }

    const nextDecl = ts.factory.updateImportDeclaration(
      statement,
      statement.modifiers,
      clause,
      ts.factory.createStringLiteral(moduleText),
      statement.assertClause,
    );
    newStatements.push(nextDecl);
  }

  // Modules that still need new import declarations.
  for (const [moduleText, names] of addMap.entries()) {
    if (usedAddModules.has(moduleText)) continue;
    // Check if a rewritten target already exists without named bindings handled above.
    const already = newStatements.some(
      (stmt) =>
        ts.isImportDeclaration(stmt) &&
        ts.isStringLiteral(stmt.moduleSpecifier) &&
        stmt.moduleSpecifier.text === moduleText,
    );
    if (already) continue;
    const decl = ts.factory.createImportDeclaration(
      undefined,
      ts.factory.createImportClause(
        false,
        undefined,
        ts.factory.createNamedImports(namedImportElements([...names])),
      ),
      ts.factory.createStringLiteral(moduleText),
    );
    newStatements.unshift(decl);
    changed = true;
  }

  if (!changed) {
    return { ok: true, next: source, changed: false };
  }

  const updated = ts.factory.updateSourceFile(sourceFile, newStatements);
  return { ok: true, next: printSourceFile(updated), changed: true };
}

export async function updateImportsInFile(
  input: UpdateImportsInput,
): Promise<MultiFileTransactionResult> {
  let relativePath: string;
  try {
    relativePath = assertWorkspaceRelative(input.path);
  } catch (error) {
    return {
      ok: false,
      isError: true,
      content: error instanceof Error ? error.message : String(error),
    };
  }

  let source: string;
  try {
    source = readWorkspaceFile(input.workspaceRoot, relativePath);
  } catch (error) {
    return {
      ok: false,
      isError: true,
      content: error instanceof Error ? error.message : String(error),
    };
  }

  const updated = updateImportsInSource(relativePath, source, {
    ...(input.add ? { add: input.add } : {}),
    ...(input.remove ? { remove: input.remove } : {}),
    ...(input.rewrite ? { rewrite: input.rewrite } : {}),
  });
  if (!updated.ok) {
    return { ok: false, isError: true, content: updated.error };
  }
  if (!updated.changed) {
    return {
      ok: true,
      content: JSON.stringify({
        ok: true,
        changed: false,
        operation: "update_imports",
        path: relativePath,
        message: "No import changes needed",
      }),
      data: { changed: false, path: relativePath },
    };
  }

  const commit = await applyMultiFileTransaction({
    workspaceRoot: input.workspaceRoot,
    projectId: input.projectId,
    runId: input.runId,
    nodeId: input.nodeId,
    projectOSRoot: input.projectOSRoot,
    edits: [{ path: relativePath, contents: updated.next }],
    ...(input.checkSyntax === true ? { checkSyntax: true } : {}),
  });

  if (!commit.ok) return commit;

  const summary = {
    ok: true,
    changed: true,
    operation: "update_imports",
    path: relativePath,
    backupId: commit.backupId,
  };
  return {
    ...commit,
    content: JSON.stringify(summary, null, 2),
    data: summary,
  };
}
