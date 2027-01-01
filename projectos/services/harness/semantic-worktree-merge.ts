/**
 * Milestone X10-C (#9) — Semantic Multi-Worktree Merge Resolver.
 *
 * Merges multiple completed worktree branches back onto a base branch:
 *   1. Non-overlapping file edits → clean sequential fast-merge.
 *   2. Low-risk additive conflicts (barrel `index.ts` exports, import
 *      blocks, independent appended test blocks) → deterministic
 *      AST / line-level additive union + optional verification.
 *   3. True semantic conflicts on overlapping function bodies → abort
 *      cleanly with a structured {@link MergeConflictPacket} carrying
 *      both hunks for agent / user resolution.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type MergeConflictReason =
  | "overlapping_function_body"
  | "non_additive_conflict"
  | "binary_or_unsupported"
  | "verification_failed"
  | "git_error";

export interface MergeConflictHunk {
  /** Side label: base / branchA / branchB / … */
  side: string;
  /** Branch name when applicable. */
  branch?: string;
  /** Unified or raw excerpt of the conflicting region. */
  content: string;
  /** Optional 1-based line range in that side's file. */
  startLine?: number;
  endLine?: number;
}

export interface MergeConflictPacket {
  path: string;
  reason: MergeConflictReason;
  message: string;
  /** Conflicting regions (typically ours + theirs; may include base). */
  hunks: MergeConflictHunk[];
  /** Symbol / function name when body-level conflict is detected. */
  symbol?: string;
  /** Branches that touched this path. */
  branches: string[];
}

export type SemanticMergeStatus =
  | "merged"
  | "aborted_conflict"
  | "aborted_error";

export interface SemanticMergeResult {
  status: SemanticMergeStatus;
  baseBranch: string;
  mergedBranches: string[];
  skippedBranches: string[];
  autoResolvedFiles: string[];
  cleanMergedFiles: string[];
  conflictPackets: MergeConflictPacket[];
  mergeCommitSha: string | null;
  verification: {
    attempted: boolean;
    ok: boolean;
    detail?: string;
  };
  notes: string[];
}

export interface SemanticWorktreeMergeInput {
  /** Repository root (must be a git checkout). */
  repoRoot: string;
  /** Branch / ref that receives merges (checked out for the operation). */
  baseBranch: string;
  /** Completed worktree branches to merge in order. */
  branches: readonly string[];
  /**
   * Optional shell verification command run after successful merges
   * (cwd = repoRoot). Non-zero exit aborts with verification_failed packet.
   */
  verifyCommand?: string;
  /** Override git binary (tests). */
  gitBin?: string;
  /** When false, do not create a merge commit for auto-resolved files
   *  that were written after a conflicted `git merge` — still stages +
   *  completes the merge. Default true. */
  commit?: boolean;
}

interface BranchFileTouch {
  branch: string;
  files: string[];
}

interface FileSides {
  path: string;
  base: string;
  versions: Array<{ branch: string; content: string }>;
}

// ---------------------------------------------------------------------------
// Git helpers
// ---------------------------------------------------------------------------

function runGit(
  cwd: string,
  args: string[],
  gitBin = "git",
  options: { trim?: boolean } = {},
): { ok: boolean; stdout: string; stderr: string; status: number | null } {
  const result = spawnSync(gitBin, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  const trim = options.trim !== false;
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  return {
    ok: result.status === 0,
    stdout: trim ? stdout.trim() : stdout,
    stderr: trim ? stderr.trim() : stderr,
    status: result.status,
  };
}

function requireGit(cwd: string, args: string[], gitBin = "git"): string {
  const result = runGit(cwd, args, gitBin);
  if (!result.ok) {
    throw new Error(
      `git ${args.join(" ")} failed: ${result.stderr || result.stdout || "unknown"}`,
    );
  }
  return result.stdout;
}

function listChangedFiles(
  repoRoot: string,
  baseRef: string,
  branch: string,
  gitBin: string,
): string[] {
  const out = requireGit(
    repoRoot,
    ["diff", "--name-only", `${baseRef}...${branch}`],
    gitBin,
  );
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function showFileAt(
  repoRoot: string,
  ref: string,
  path: string,
  gitBin: string,
): string | null {
  const result = runGit(repoRoot, ["show", `${ref}:${path}`], gitBin, {
    trim: false,
  });
  if (!result.ok) return null;
  return result.stdout;
}

function abortMergeState(repoRoot: string, gitBin: string): void {
  runGit(repoRoot, ["merge", "--abort"], gitBin);
}

// ---------------------------------------------------------------------------
// Additive resolution helpers
// ---------------------------------------------------------------------------

const EXPORT_LINE_RE =
  /^\s*export\s+(?:\{[^}]*\}|type\s+\{[^}]*\}|default\s+|async\s+|function\b|class\b|const\b|let\b|var\b|\*\s+from\b).*$/u;
const EXPORT_STAR_RE = /^\s*export\s+\*\s+from\s+['"].+['"]\s*;?\s*$/u;
const EXPORT_NAMED_FROM_RE =
  /^\s*export\s+(?:type\s+)?\{[^}]+\}\s+from\s+['"].+['"]\s*;?\s*$/u;
const EXPORT_DECL_RE =
  /^\s*export\s+(?:async\s+)?(?:function|class|const|let|var|type|interface|enum)\b/u;
const IMPORT_LINE_RE = /^\s*import\s+.+\s+from\s+['"].+['"]\s*;?\s*$/u;
const IMPORT_SIDE_EFFECT_RE = /^\s*import\s+['"].+['"]\s*;?\s*$/u;
const IMPORT_TYPE_RE =
  /^\s*import\s+type\s+.+\s+from\s+['"].+['"]\s*;?\s*$/u;

function isExportLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("/*")) {
    return false;
  }
  return (
    EXPORT_STAR_RE.test(line) ||
    EXPORT_NAMED_FROM_RE.test(line) ||
    EXPORT_DECL_RE.test(line) ||
    (trimmed.startsWith("export ") && EXPORT_LINE_RE.test(line))
  );
}

function isImportLine(line: string): boolean {
  return (
    IMPORT_LINE_RE.test(line) ||
    IMPORT_SIDE_EFFECT_RE.test(line) ||
    IMPORT_TYPE_RE.test(line)
  );
}

function normalizeExportKey(line: string): string {
  return line.replace(/\s+/gu, " ").replace(/;?\s*$/u, ";").trim();
}

function normalizeImportKey(line: string): string {
  return line.replace(/\s+/gu, " ").replace(/;?\s*$/u, ";").trim();
}

function looksLikeBarrelIndex(path: string, content: string): boolean {
  const base = path.replace(/\\/gu, "/").split("/").pop() ?? "";
  if (!/^index\.(ts|tsx|js|mjs|cjs)$/u.test(base)) return false;
  const lines = content.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length === 0) return false;
  const exportLines = lines.filter((l) => isExportLine(l));
  // Barrel = mostly re-exports / export decls, little other logic.
  return exportLines.length >= Math.ceil(lines.length * 0.6);
}

function unionBarrelExports(base: string, versions: string[]): string | null {
  // Start from base lines; append unique export lines from each version
  // in stable sorted order for determinism across branch order.
  const baseLines = base.split("\n");
  const seen = new Set(
    baseLines.filter(isExportLine).map(normalizeExportKey),
  );
  const extras: string[] = [];
  for (const version of versions) {
    for (const line of version.split("\n")) {
      if (!isExportLine(line)) continue;
      const key = normalizeExportKey(line);
      if (seen.has(key)) continue;
      seen.add(key);
      extras.push(normalizeExportKey(line).replace(/;$/u, "") + ";");
    }
  }
  extras.sort((a, b) => a.localeCompare(b));

  // Drop trailing empty lines from base, append extras, ensure trailing newline.
  let body = baseLines.join("\n");
  if (!body.endsWith("\n") && body.length > 0) body += "\n";
  if (extras.length === 0) return body;
  if (body.length > 0 && !body.endsWith("\n")) body += "\n";
  body += extras.join("\n");
  if (!body.endsWith("\n")) body += "\n";
  return body;
}

function unionImportBlocks(base: string, versions: string[]): string | null {
  // Only safe when non-import regions are identical across sides.
  const stripImports = (text: string): { imports: string[]; rest: string } => {
    const lines = text.split("\n");
    const imports: string[] = [];
    const rest: string[] = [];
    let seenNonImport = false;
    for (const line of lines) {
      if (!seenNonImport && (isImportLine(line) || line.trim() === "")) {
        if (isImportLine(line)) imports.push(line);
        else if (imports.length > 0) {
          // blank line inside import block — skip
        } else {
          rest.push(line);
        }
        continue;
      }
      seenNonImport = true;
      rest.push(line);
    }
    return { imports, rest: rest.join("\n") };
  };

  const baseParts = stripImports(base);
  const versionParts = versions.map(stripImports);
  for (const part of versionParts) {
    if (part.rest.replace(/\s+$/u, "") !== baseParts.rest.replace(/\s+$/u, "")) {
      // Non-import body diverged — not an import-only additive conflict.
      return null;
    }
  }

  const seen = new Set(baseParts.imports.map(normalizeImportKey));
  const extras: string[] = [];
  for (const part of versionParts) {
    for (const line of part.imports) {
      const key = normalizeImportKey(line);
      if (seen.has(key)) continue;
      seen.add(key);
      extras.push(normalizeImportKey(line).replace(/;$/u, "") + ";");
    }
  }
  extras.sort((a, b) => a.localeCompare(b));

  const importBlock = [...baseParts.imports.map((l) => normalizeImportKey(l).replace(/;$/u, "") + ";"), ...extras];
  const rest = baseParts.rest.replace(/^\n+/u, "");
  let out = "";
  if (importBlock.length > 0) {
    out += importBlock.join("\n") + "\n";
    if (rest.length > 0) out += "\n";
  }
  out += rest;
  if (!out.endsWith("\n") && out.length > 0) out += "\n";
  return out;
}

function isTestPath(path: string): boolean {
  const norm = path.replace(/\\/gu, "/");
  return (
    /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/u.test(norm) ||
    /\/__tests__\//u.test(norm)
  );
}

/**
 * If each version only appends after a shared prefix matching base,
 * concatenate the unique suffixes (independent appended test blocks).
 */
function unionAppendedTestBlocks(
  base: string,
  versions: string[],
): string | null {
  const baseNorm = base.endsWith("\n") ? base : `${base}\n`;
  const suffixes: string[] = [];
  for (const version of versions) {
    const v = version.endsWith("\n") ? version : `${version}\n`;
    if (!v.startsWith(baseNorm)) {
      // Allow version that equals base (no-op).
      if (v === baseNorm) continue;
      return null;
    }
    const suffix = v.slice(baseNorm.length);
    if (suffix.length === 0) continue;
    suffixes.push(suffix);
  }
  if (suffixes.length === 0) return baseNorm;
  // Deduplicate identical suffixes.
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const suffix of suffixes) {
    if (seen.has(suffix)) continue;
    seen.add(suffix);
    unique.push(suffix);
  }
  unique.sort((a, b) => a.localeCompare(b));
  return baseNorm + unique.join("");
}

interface FunctionBodySpan {
  name: string;
  startLine: number;
  endLine: number;
  text: string;
}

function collectFunctionBodies(content: string, fileName: string): FunctionBodySpan[] {
  const kind = fileName.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : fileName.endsWith(".jsx")
      ? ts.ScriptKind.JSX
      : fileName.endsWith(".js") || fileName.endsWith(".mjs") || fileName.endsWith(".cjs")
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    fileName,
    content,
    ts.ScriptTarget.Latest,
    true,
    kind,
  );
  const out: FunctionBodySpan[] = [];

  const visit = (node: ts.Node): void => {
    let name: string | undefined;
    let body: ts.ConciseBody | undefined;
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      name = node.name.text;
      body = node.body;
    } else if (ts.isMethodDeclaration(node) && node.name && node.body) {
      name = node.name.getText(sourceFile);
      body = node.body;
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) ||
        ts.isFunctionExpression(node.initializer))
    ) {
      name = node.name.text;
      body = node.initializer.body;
    }
    if (name && body) {
      const start = sourceFile.getLineAndCharacterOfPosition(body.getStart(sourceFile));
      const end = sourceFile.getLineAndCharacterOfPosition(body.getEnd());
      out.push({
        name,
        startLine: start.line + 1,
        endLine: end.line + 1,
        text: body.getText(sourceFile),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return out;
}

function detectOverlappingFunctionBodies(
  path: string,
  base: string,
  versions: Array<{ branch: string; content: string }>,
): MergeConflictPacket | null {
  if (!/\.(ts|tsx|js|jsx|mjs|cjs)$/u.test(path)) return null;
  const baseBodies = new Map(
    collectFunctionBodies(base, path).map((b) => [b.name, b]),
  );
  const changedByName = new Map<
    string,
    Array<{ branch: string; body: FunctionBodySpan; baseBody?: FunctionBodySpan }>
  >();

  for (const version of versions) {
    const bodies = collectFunctionBodies(version.content, path);
    for (const body of bodies) {
      const baseBody = baseBodies.get(body.name);
      if (baseBody && baseBody.text === body.text) continue;
      if (!baseBody && body.text.length === 0) continue;
      const list = changedByName.get(body.name) ?? [];
      list.push({
        branch: version.branch,
        body,
        ...(baseBody ? { baseBody } : {}),
      });
      changedByName.set(body.name, list);
    }
  }

  for (const [name, changes] of changedByName) {
    if (changes.length < 2) continue;
    // Distinct body texts across branches → semantic conflict.
    const texts = new Set(changes.map((c) => c.body.text));
    if (texts.size < 2) continue;
    const baseBody = changes[0]?.baseBody;
    const hunks: MergeConflictHunk[] = [];
    if (baseBody) {
      hunks.push({
        side: "base",
        content: baseBody.text,
        startLine: baseBody.startLine,
        endLine: baseBody.endLine,
      });
    }
    for (const change of changes) {
      hunks.push({
        side: change.branch,
        branch: change.branch,
        content: change.body.text,
        startLine: change.body.startLine,
        endLine: change.body.endLine,
      });
    }
    return {
      path,
      reason: "overlapping_function_body",
      message: `Function "${name}" was modified differently on multiple branches`,
      hunks,
      symbol: name,
      branches: changes.map((c) => c.branch),
    };
  }
  return null;
}

export type AdditiveResolveKind =
  | "barrel_exports"
  | "import_block"
  | "appended_tests"
  | null;

/**
 * Attempt deterministic additive resolution for a conflicted text file.
 * Returns merged content + kind, or null when unsafe.
 */
export function tryAdditiveResolve(
  path: string,
  base: string,
  versions: Array<{ branch: string; content: string }>,
): { content: string; kind: Exclude<AdditiveResolveKind, null> } | null {
  const contents = versions.map((v) => v.content);

  // Body-level conflicts always win over additive heuristics.
  const bodyConflict = detectOverlappingFunctionBodies(path, base, versions);
  if (bodyConflict) return null;

  if (looksLikeBarrelIndex(path, base) || versions.some((v) => looksLikeBarrelIndex(path, v.content))) {
    const merged = unionBarrelExports(base, contents);
    if (merged !== null) return { content: merged, kind: "barrel_exports" };
  }

  const importMerged = unionImportBlocks(base, contents);
  if (importMerged !== null) {
    // Only claim import_block when at least one side added imports.
    const baseImports = base.split("\n").filter(isImportLine).length;
    const maxImports = Math.max(
      ...contents.map((c) => c.split("\n").filter(isImportLine).length),
      baseImports,
    );
    if (maxImports > baseImports) {
      return { content: importMerged, kind: "import_block" };
    }
  }

  if (isTestPath(path)) {
    const appended = unionAppendedTestBlocks(base, contents);
    if (appended !== null) {
      return { content: appended, kind: "appended_tests" };
    }
  }

  return null;
}

/**
 * Build a MergeConflictPacket for a non-resolvable path.
 */
export function buildMergeConflictPacket(input: {
  path: string;
  base: string;
  versions: Array<{ branch: string; content: string }>;
  reason?: MergeConflictReason;
  message?: string;
}): MergeConflictPacket {
  const body = detectOverlappingFunctionBodies(
    input.path,
    input.base,
    input.versions,
  );
  if (body) return body;

  const hunks: MergeConflictHunk[] = [
    { side: "base", content: input.base },
    ...input.versions.map((v) => ({
      side: v.branch,
      branch: v.branch,
      content: v.content,
    })),
  ];
  return {
    path: input.path,
    reason: input.reason ?? "non_additive_conflict",
    message:
      input.message ??
      `Unable to auto-resolve additive conflict for ${input.path}`,
    hunks,
    branches: input.versions.map((v) => v.branch),
  };
}

// ---------------------------------------------------------------------------
// Public merge entry
// ---------------------------------------------------------------------------

function checkoutBranch(
  repoRoot: string,
  branch: string,
  gitBin: string,
): void {
  const result = runGit(repoRoot, ["checkout", branch], gitBin);
  if (!result.ok) {
    throw new Error(
      `Failed to checkout ${branch}: ${result.stderr || result.stdout}`,
    );
  }
}

function ensureOnBranch(
  repoRoot: string,
  branch: string,
  gitBin: string,
): void {
  const head = requireGit(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"], gitBin);
  if (head !== branch) {
    checkoutBranch(repoRoot, branch, gitBin);
  }
}

/**
 * Merge multiple completed worktree branches onto `baseBranch` with
 * semantic additive conflict handling.
 */
export function mergeWorktreeBranches(
  input: SemanticWorktreeMergeInput,
): SemanticMergeResult {
  const gitBin = input.gitBin ?? "git";
  const repoRoot = resolve(input.repoRoot);
  const notes: string[] = [];
  const autoResolvedFiles: string[] = [];
  const cleanMergedFiles: string[] = [];
  const conflictPackets: MergeConflictPacket[] = [];
  const mergedBranches: string[] = [];
  const skippedBranches: string[] = [];

  if (!existsSync(join(repoRoot, ".git")) && !existsSync(repoRoot)) {
    return {
      status: "aborted_error",
      baseBranch: input.baseBranch,
      mergedBranches,
      skippedBranches: [...input.branches],
      autoResolvedFiles,
      cleanMergedFiles,
      conflictPackets: [
        {
          path: "",
          reason: "git_error",
          message: `Repository root does not exist: ${repoRoot}`,
          hunks: [],
          branches: [...input.branches],
        },
      ],
      mergeCommitSha: null,
      verification: { attempted: false, ok: false },
      notes: ["repo_missing"],
    };
  }

  try {
    ensureOnBranch(repoRoot, input.baseBranch, gitBin);
  } catch (error) {
    return {
      status: "aborted_error",
      baseBranch: input.baseBranch,
      mergedBranches,
      skippedBranches: [...input.branches],
      autoResolvedFiles,
      cleanMergedFiles,
      conflictPackets: [
        {
          path: "",
          reason: "git_error",
          message: error instanceof Error ? error.message : String(error),
          hunks: [],
          branches: [...input.branches],
        },
      ],
      mergeCommitSha: null,
      verification: { attempted: false, ok: false },
      notes: ["checkout_failed"],
    };
  }

  const baseTipBefore = requireGit(repoRoot, ["rev-parse", "HEAD"], gitBin);

  // Analyze touches relative to the original base tip so overlap detection
  // is stable regardless of merge order.
  const touches: BranchFileTouch[] = input.branches.map((branch) => ({
    branch,
    files: listChangedFiles(repoRoot, baseTipBefore, branch, gitBin),
  }));

  const fileOwners = new Map<string, string[]>();
  for (const touch of touches) {
    for (const file of touch.files) {
      const owners = fileOwners.get(file) ?? [];
      owners.push(touch.branch);
      fileOwners.set(file, owners);
    }
  }

  const overlappingFiles = [...fileOwners.entries()]
    .filter(([, owners]) => owners.length > 1)
    .map(([path]) => path)
    .sort();

  // Pre-resolve overlapping files that are purely additive BEFORE merging,
  // so we know whether to abort early on semantic body conflicts.
  const preResolved = new Map<string, string>();
  for (const path of overlappingFiles) {
    const owners = fileOwners.get(path) ?? [];
    const baseContent = showFileAt(repoRoot, baseTipBefore, path, gitBin) ?? "";
    const versions = owners.map((branch) => ({
      branch,
      content: showFileAt(repoRoot, branch, path, gitBin) ?? "",
    }));

    // Identical contents across owners — not a real conflict.
    const uniqueContents = new Set(versions.map((v) => v.content));
    if (uniqueContents.size <= 1) {
      notes.push(`overlap_identical:${path}`);
      continue;
    }

    const bodyConflict = detectOverlappingFunctionBodies(
      path,
      baseContent,
      versions,
    );
    if (bodyConflict) {
      conflictPackets.push(bodyConflict);
      continue;
    }

    const resolved = tryAdditiveResolve(path, baseContent, versions);
    if (!resolved) {
      conflictPackets.push(
        buildMergeConflictPacket({
          path,
          base: baseContent,
          versions,
        }),
      );
      continue;
    }
    preResolved.set(path, resolved.content);
    notes.push(`pre_resolved:${path}:${resolved.kind}`);
  }

  if (conflictPackets.length > 0) {
    return {
      status: "aborted_conflict",
      baseBranch: input.baseBranch,
      mergedBranches,
      skippedBranches: [...input.branches],
      autoResolvedFiles: [],
      cleanMergedFiles,
      conflictPackets,
      mergeCommitSha: null,
      verification: { attempted: false, ok: false },
      notes,
    };
  }

  // Sequential merges. For overlapping additive files, prefer ours then
  // write the pre-resolved union after each conflicted merge.
  for (const branch of input.branches) {
    ensureOnBranch(repoRoot, input.baseBranch, gitBin);
    const merge = runGit(
      repoRoot,
      [
        "merge",
        "--no-ff",
        "--no-edit",
        "-m",
        `Semantic merge ${branch} onto ${input.baseBranch}`,
        branch,
      ],
      gitBin,
    );

    if (merge.ok) {
      mergedBranches.push(branch);
      const touched = touches.find((t) => t.branch === branch)?.files ?? [];
      for (const file of touched) {
        if (!cleanMergedFiles.includes(file) && !preResolved.has(file)) {
          cleanMergedFiles.push(file);
        }
      }
      continue;
    }

    // Conflict — apply pre-resolved unions for known additive paths.
    const unmerged = requireGit(
      repoRoot,
      ["diff", "--name-only", "--diff-filter=U"],
      gitBin,
    )
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

    let failed = false;
    for (const path of unmerged) {
      const resolvedContent = preResolved.get(path);
      if (resolvedContent === undefined) {
        const baseContent =
          showFileAt(repoRoot, baseTipBefore, path, gitBin) ?? "";
        const versions = (fileOwners.get(path) ?? [branch]).map((b) => ({
          branch: b,
          content: showFileAt(repoRoot, b, path, gitBin) ?? "",
        }));
        conflictPackets.push(
          buildMergeConflictPacket({
            path,
            base: baseContent,
            versions,
          }),
        );
        failed = true;
        continue;
      }
      const absolute = join(repoRoot, path);
      mkdirSync(dirname(absolute), { recursive: true });
      writeFileSync(absolute, resolvedContent, "utf8");
      const add = runGit(repoRoot, ["add", "--", path], gitBin);
      if (!add.ok) {
        conflictPackets.push({
          path,
          reason: "git_error",
          message: `Failed to stage auto-resolved file: ${add.stderr || add.stdout}`,
          hunks: [{ side: "resolved", content: resolvedContent }],
          branches: fileOwners.get(path) ?? [branch],
        });
        failed = true;
        continue;
      }
      if (!autoResolvedFiles.includes(path)) autoResolvedFiles.push(path);
    }

    if (failed || conflictPackets.length > 0) {
      abortMergeState(repoRoot, gitBin);
      skippedBranches.push(
        ...input.branches.filter((b) => !mergedBranches.includes(b)),
      );
      return {
        status: "aborted_conflict",
        baseBranch: input.baseBranch,
        mergedBranches,
        skippedBranches,
        autoResolvedFiles,
        cleanMergedFiles,
        conflictPackets,
        mergeCommitSha: null,
        verification: { attempted: false, ok: false },
        notes,
      };
    }

    // Finish the merge commit if git left us in a merging state.
    const merging =
      existsSync(join(repoRoot, ".git", "MERGE_HEAD")) ||
      runGit(repoRoot, ["rev-parse", "-q", "--verify", "MERGE_HEAD"], gitBin).ok;
    if (merging) {
      runGit(repoRoot, ["config", "user.email", "semantic-merge@projectos.local"], gitBin);
      runGit(repoRoot, ["config", "user.name", "Semantic Worktree Merge"], gitBin);
      const commit = runGit(
        repoRoot,
        [
          "commit",
          "--no-edit",
          "-m",
          `Semantic merge ${branch} onto ${input.baseBranch} (additive resolve)`,
        ],
        gitBin,
      );
      if (!commit.ok) {
        abortMergeState(repoRoot, gitBin);
        return {
          status: "aborted_error",
          baseBranch: input.baseBranch,
          mergedBranches,
          skippedBranches: input.branches.filter(
            (b) => !mergedBranches.includes(b),
          ),
          autoResolvedFiles,
          cleanMergedFiles,
          conflictPackets: [
            {
              path: "",
              reason: "git_error",
              message: commit.stderr || commit.stdout || "merge commit failed",
              hunks: [],
              branches: [branch],
            },
          ],
          mergeCommitSha: null,
          verification: { attempted: false, ok: false },
          notes,
        };
      }
    }

    // After finishing the merge, rewrite overlapping additive files to the
    // full multi-branch union (a 2-way merge may only have seen one side).
    for (const [path, content] of preResolved) {
      const absolute = join(repoRoot, path);
      const current = existsSync(absolute)
        ? readFileSync(absolute, "utf8")
        : "";
      if (current !== content) {
        mkdirSync(dirname(absolute), { recursive: true });
        writeFileSync(absolute, content, "utf8");
        runGit(repoRoot, ["add", "--", path], gitBin);
        if (!autoResolvedFiles.includes(path)) autoResolvedFiles.push(path);
      }
    }

    // If we rewrote files after the merge commit, create a follow-up commit.
    const dirty = runGit(repoRoot, ["status", "--porcelain"], gitBin);
    if (dirty.stdout.trim()) {
      runGit(
        repoRoot,
        [
          "commit",
          "-m",
          `Apply additive union after merging ${branch}`,
        ],
        gitBin,
      );
    }

    mergedBranches.push(branch);
  }

  // Final pass: ensure all pre-resolved unions are present on base.
  for (const [path, content] of preResolved) {
    const absolute = join(repoRoot, path);
    const current = existsSync(absolute) ? readFileSync(absolute, "utf8") : "";
    if (current !== content) {
      mkdirSync(dirname(absolute), { recursive: true });
      writeFileSync(absolute, content, "utf8");
      runGit(repoRoot, ["add", "--", path], gitBin);
      if (!autoResolvedFiles.includes(path)) autoResolvedFiles.push(path);
    }
  }
  const dirtyFinal = runGit(repoRoot, ["status", "--porcelain"], gitBin);
  if (dirtyFinal.stdout.trim()) {
    runGit(
      repoRoot,
      ["commit", "-m", "Finalize semantic additive unions"],
      gitBin,
    );
  }

  const mergeCommitSha = requireGit(repoRoot, ["rev-parse", "HEAD"], gitBin);

  let verification: SemanticMergeResult["verification"] = {
    attempted: false,
    ok: true,
  };
  if (input.verifyCommand?.trim()) {
    verification = { attempted: true, ok: false };
    const verify = spawnSync(input.verifyCommand, {
      cwd: repoRoot,
      encoding: "utf8",
      shell: true,
      env: process.env,
    });
    if (verify.status === 0) {
      verification = { attempted: true, ok: true };
    } else {
      verification = {
        attempted: true,
        ok: false,
        detail: (verify.stderr || verify.stdout || "verify failed").trim(),
      };
      conflictPackets.push({
        path: "",
        reason: "verification_failed",
        message: verification.detail ?? "verification failed",
        hunks: [],
        branches: [...mergedBranches],
      });
      return {
        status: "aborted_conflict",
        baseBranch: input.baseBranch,
        mergedBranches,
        skippedBranches,
        autoResolvedFiles,
        cleanMergedFiles,
        conflictPackets,
        mergeCommitSha,
        verification,
        notes,
      };
    }
  }

  return {
    status: "merged",
    baseBranch: input.baseBranch,
    mergedBranches,
    skippedBranches,
    autoResolvedFiles,
    cleanMergedFiles,
    conflictPackets,
    mergeCommitSha,
    verification,
    notes,
  };
}

/**
 * Milestone X11-B alias — semantic additive multi-worktree merge resolution.
 * Identical to {@link mergeWorktreeBranches}; kept as the stable harness
 * entrypoint name used by {@link DagWorktreeOrchestrator}.
 */
export function resolveSemanticWorktreeMerge(
  input: SemanticWorktreeMergeInput,
): SemanticMergeResult {
  return mergeWorktreeBranches(input);
}

export function createSemanticWorktreeMerger() {
  return {
    mergeWorktreeBranches,
    resolveSemanticWorktreeMerge,
    tryAdditiveResolve,
    buildMergeConflictPacket,
  };
}

/** Relative path helper exported for tests. */
export function relativizeRepoPath(repoRoot: string, absolutePath: string): string {
  return relative(resolve(repoRoot), resolve(absolutePath)).replace(/\\/gu, "/");
}

export type { FileSides, BranchFileTouch };
