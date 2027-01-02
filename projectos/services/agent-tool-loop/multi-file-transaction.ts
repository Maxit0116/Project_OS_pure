/**
 * Atomic multi-file transactional editing for AgentToolLoop (V5-1).
 *
 * Validates every edit in memory (path bounds, search anchors, optional
 * syntax checks) BEFORE mutating disk. Commits via RecoverableWriteTransactionKernel
 * as one unit — any validation failure yields zero partial writes.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { createTwoFilesPatch } from "diff";
import ts from "typescript";

import {
  RecoverableWriteTransactionKernel,
  bindCreateAuthorization,
  bindExistingFileAuthorization,
  type AuthorizedWriteOperation,
} from "../recoverable-write-transaction.js";
import {
  applyHunksToText,
  buildMatchContextHint,
  findOccurrenceLines,
  type PatchHunk,
} from "./patch-editor.js";
import {
  assertWorkspaceRelative,
  resolveWorkspaceDestination,
  resolveWorkspaceFile,
} from "./path-safety.js";
import type { AgentFileDiffRecord } from "./types.js";

export type MultiFileEditKind = "patch" | "create" | "delete" | "write";

export interface MultiFileEditSpec {
  path: string;
  /** Search/replace hunks (patch). Mutually exclusive with contents/delete. */
  hunks?: readonly PatchHunk[];
  /** Full-file contents for create or overwrite. */
  contents?: string;
  /** Explicit create (requires contents; fails if file exists). */
  create?: boolean;
  /** Safe delete of an existing file. */
  delete?: boolean;
}

export interface MultiFileTransactionInput {
  workspaceRoot: string;
  projectId: string;
  runId: string;
  nodeId: string;
  projectOSRoot: string;
  edits: readonly MultiFileEditSpec[];
  /** When true, reject edits that introduce TypeScript/JS parse errors. */
  checkSyntax?: boolean;
  kernel?: RecoverableWriteTransactionKernel;
}

export interface MultiFileMismatchDiagnostic {
  path: string;
  editIndex: number;
  hunkIndex?: number;
  reason: string;
  nearbyLines?: string;
}

export interface MultiFilePreparedChange {
  path: string;
  kind: MultiFileEditKind;
  beforeText: string | null;
  afterText: string | null;
  beforeBytes?: Uint8Array;
  afterBytes?: Uint8Array;
}

export interface MultiFileTransactionResult {
  ok: boolean;
  content: string;
  isError?: boolean;
  backupId?: string;
  fileDiffs?: AgentFileDiffRecord[];
  mismatch?: MultiFileMismatchDiagnostic;
  prepared?: MultiFilePreparedChange[];
  data?: Record<string, unknown>;
}

function sha256Hex(bytes: Uint8Array | string): string {
  const data = typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes;
  return `sha256:${createHash("sha256").update(data).digest("hex")}`;
}

function scriptKindForPath(path: string): ts.ScriptKind {
  if (path.endsWith(".tsx") || path.endsWith(".jsx")) return ts.ScriptKind.TSX;
  if (path.endsWith(".js") || path.endsWith(".mjs") || path.endsWith(".cjs")) {
    return ts.ScriptKind.JS;
  }
  if (path.endsWith(".json")) return ts.ScriptKind.JSON;
  return ts.ScriptKind.TS;
}

function isSyntaxCheckable(path: string): boolean {
  return /\.(?:[cm]?[jt]sx?|json)$/u.test(path);
}

/** Parse-check TypeScript/JS/JSON sources; returns first diagnostic message or null. */
export function checkSourceSyntax(
  path: string,
  source: string,
): string | null {
  if (!isSyntaxCheckable(path)) return null;
  try {
    const sourceFile = ts.createSourceFile(
      path,
      source,
      ts.ScriptTarget.Latest,
      true,
      scriptKindForPath(path),
    );
    const parseDiagnostics = (
      sourceFile as ts.SourceFile & {
        parseDiagnostics?: readonly ts.Diagnostic[];
      }
    ).parseDiagnostics;
    if (!parseDiagnostics || parseDiagnostics.length === 0) return null;
    const first = parseDiagnostics[0]!;
    const message = ts.flattenDiagnosticMessageText(first.messageText, "\n");
    const line =
      typeof first.start === "number"
        ? sourceFile.getLineAndCharacterOfPosition(first.start).line + 1
        : undefined;
    return line !== undefined
      ? `syntax error at line ${line}: ${message}`
      : `syntax error: ${message}`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function fileExists(workspaceRoot: string, relativePath: string): boolean {
  const dest = resolveWorkspaceDestination(workspaceRoot, relativePath);
  if (!existsSync(dest)) return false;
  try {
    resolveWorkspaceFile(workspaceRoot, relativePath);
    return true;
  } catch {
    return false;
  }
}

function readTextIfExists(
  workspaceRoot: string,
  relativePath: string,
): { exists: boolean; text: string; bytes?: Uint8Array } {
  if (!fileExists(workspaceRoot, relativePath)) {
    return { exists: false, text: "" };
  }
  const bytes = readFileSync(resolveWorkspaceFile(workspaceRoot, relativePath));
  return { exists: true, text: Buffer.from(bytes).toString("utf8"), bytes };
}

function classifyEdit(edit: MultiFileEditSpec): MultiFileEditKind | null {
  const hasHunks = Boolean(edit.hunks && edit.hunks.length > 0);
  const hasContents = typeof edit.contents === "string";
  const isDelete = edit.delete === true;
  const isCreate = edit.create === true;

  if (isDelete) {
    if (hasHunks || hasContents || isCreate) return null;
    return "delete";
  }
  if (isCreate) {
    if (!hasContents || hasHunks) return null;
    return "create";
  }
  if (hasHunks && hasContents) return null;
  if (hasHunks) return "patch";
  if (hasContents) return "write";
  return null;
}

function nearbyFromHunkFailure(
  text: string,
  hunk: PatchHunk,
  error: string,
): string | undefined {
  const lines = findOccurrenceLines(text, hunk.oldText);
  if (error.includes("not found") || error.includes("matched")) {
    return buildMatchContextHint(text, hunk.oldText, lines);
  }
  return buildMatchContextHint(text, hunk.oldText, lines);
}

/**
 * Validate and materialize all edits in memory. Never writes to disk.
 */
export function prepareMultiFileEdits(
  input: Pick<
    MultiFileTransactionInput,
    "workspaceRoot" | "edits" | "checkSyntax"
  >,
):
  | { ok: true; changes: MultiFilePreparedChange[] }
  | { ok: false; mismatch: MultiFileMismatchDiagnostic } {
  if (!Array.isArray(input.edits) || input.edits.length === 0) {
    return {
      ok: false,
      mismatch: {
        path: "",
        editIndex: -1,
        reason: "edits must be a non-empty array",
      },
    };
  }

  const seen = new Set<string>();
  const changes: MultiFilePreparedChange[] = [];
  /** In-memory overlay so later edits in the batch see earlier results. */
  const overlay = new Map<string, string | null>();

  for (const [editIndex, edit] of input.edits.entries()) {
    let relativePath: string;
    try {
      relativePath = assertWorkspaceRelative(edit.path);
    } catch (error) {
      return {
        ok: false,
        mismatch: {
          path: typeof edit.path === "string" ? edit.path : "",
          editIndex,
          reason: error instanceof Error ? error.message : String(error),
        },
      };
    }

    if (seen.has(relativePath)) {
      return {
        ok: false,
        mismatch: {
          path: relativePath,
          editIndex,
          reason: `Duplicate path in batch: '${relativePath}' (each path may appear once)`,
        },
      };
    }
    seen.add(relativePath);

    const kind = classifyEdit(edit);
    if (!kind) {
      return {
        ok: false,
        mismatch: {
          path: relativePath,
          editIndex,
          reason:
            "Each edit must be exactly one of: hunks[], contents (create/write), or delete=true",
        },
      };
    }

    const overlayValue = overlay.get(relativePath);
    const onDisk =
      overlayValue === undefined
        ? readTextIfExists(input.workspaceRoot, relativePath)
        : {
            exists: overlayValue !== null,
            text: overlayValue ?? "",
            bytes:
              overlayValue !== null
                ? Buffer.from(overlayValue, "utf8")
                : undefined,
          };

    if (kind === "delete") {
      if (!onDisk.exists) {
        return {
          ok: false,
          mismatch: {
            path: relativePath,
            editIndex,
            reason: `Cannot delete missing file '${relativePath}'`,
          },
        };
      }
      overlay.set(relativePath, null);
      changes.push({
        path: relativePath,
        kind,
        beforeText: onDisk.text,
        afterText: null,
        ...(onDisk.bytes ? { beforeBytes: onDisk.bytes } : {}),
      });
      continue;
    }

    if (kind === "create") {
      if (onDisk.exists) {
        return {
          ok: false,
          mismatch: {
            path: relativePath,
            editIndex,
            reason: `Cannot create '${relativePath}': file already exists`,
          },
        };
      }
      const afterText = edit.contents!;
      if (input.checkSyntax) {
        const syntaxError = checkSourceSyntax(relativePath, afterText);
        if (syntaxError) {
          return {
            ok: false,
            mismatch: {
              path: relativePath,
              editIndex,
              reason: syntaxError,
            },
          };
        }
      }
      overlay.set(relativePath, afterText);
      changes.push({
        path: relativePath,
        kind,
        beforeText: null,
        afterText,
        afterBytes: Buffer.from(afterText, "utf8"),
      });
      continue;
    }

    if (kind === "write") {
      const afterText = edit.contents!;
      if (input.checkSyntax) {
        const syntaxError = checkSourceSyntax(relativePath, afterText);
        if (syntaxError) {
          return {
            ok: false,
            mismatch: {
              path: relativePath,
              editIndex,
              reason: syntaxError,
            },
          };
        }
      }
      if (onDisk.exists && onDisk.text === afterText) {
        // No-op write — skip disk mutation but keep overlay consistent.
        overlay.set(relativePath, afterText);
        continue;
      }
      overlay.set(relativePath, afterText);
      changes.push({
        path: relativePath,
        kind: onDisk.exists ? "write" : "create",
        beforeText: onDisk.exists ? onDisk.text : null,
        afterText,
        ...(onDisk.bytes ? { beforeBytes: onDisk.bytes } : {}),
        afterBytes: Buffer.from(afterText, "utf8"),
      });
      continue;
    }

    // patch
    if (!onDisk.exists) {
      return {
        ok: false,
        mismatch: {
          path: relativePath,
          editIndex,
          reason: `Cannot apply hunks to missing file '${relativePath}'`,
        },
      };
    }
    const hunks = edit.hunks!;
    let working = onDisk.text;
    for (const [hunkIndex, hunk] of hunks.entries()) {
      const applied = applyHunksToText(working, [hunk]);
      if (!applied.ok) {
        const nearby = nearbyFromHunkFailure(working, hunk, applied.error);
        return {
          ok: false,
          mismatch: {
            path: relativePath,
            editIndex,
            hunkIndex,
            reason: applied.error,
            ...(nearby ? { nearbyLines: nearby } : {}),
          },
        };
      }
      working = applied.next;
    }
    if (input.checkSyntax) {
      const syntaxError = checkSourceSyntax(relativePath, working);
      if (syntaxError) {
        return {
          ok: false,
          mismatch: {
            path: relativePath,
            editIndex,
            reason: syntaxError,
          },
        };
      }
    }
    if (working === onDisk.text) {
      overlay.set(relativePath, working);
      continue;
    }
    overlay.set(relativePath, working);
    changes.push({
      path: relativePath,
      kind: "patch",
      beforeText: onDisk.text,
      afterText: working,
      ...(onDisk.bytes ? { beforeBytes: onDisk.bytes } : {}),
      afterBytes: Buffer.from(working, "utf8"),
    });
  }

  return { ok: true, changes };
}

function toFileDiff(change: MultiFilePreparedChange, backupId?: string): AgentFileDiffRecord {
  const before = change.beforeText ?? "";
  const after = change.afterText ?? "";
  return {
    path: change.path,
    ...(change.beforeBytes ? { beforeSha256: sha256Hex(change.beforeBytes) } : {}),
    ...(change.afterBytes
      ? { afterSha256: sha256Hex(change.afterBytes) }
      : change.kind === "delete" && change.beforeBytes
        ? { afterSha256: sha256Hex("") }
        : {}),
    diff: createTwoFilesPatch(
      change.path,
      change.path,
      before,
      after,
      "",
      "",
      { context: 3 },
    ),
    ...(backupId ? { backupId } : {}),
  };
}

/**
 * Atomically apply a multi-file edit batch.
 * Validation failure → no disk mutation. Commit uses one recoverable transaction.
 */
export async function applyMultiFileTransaction(
  input: MultiFileTransactionInput,
): Promise<MultiFileTransactionResult> {
  const prepared = prepareMultiFileEdits(input);
  if (!prepared.ok) {
    const mismatch = prepared.mismatch;
    const content = JSON.stringify(
      {
        ok: false,
        error: "multi_file_patch_mismatch",
        mismatch,
      },
      null,
      2,
    );
    return {
      ok: false,
      isError: true,
      content,
      mismatch,
      data: { mismatch },
    };
  }

  if (prepared.changes.length === 0) {
    return {
      ok: true,
      content: JSON.stringify({
        ok: true,
        changed: false,
        filesChanged: [],
        message: "No content change",
      }),
      data: { changed: false, filesChanged: [] },
      prepared: [],
    };
  }

  // Ensure create parents exist only after validation succeeds.
  for (const change of prepared.changes) {
    if (change.kind === "create" || (change.kind === "write" && change.beforeText === null)) {
      mkdirSync(
        dirname(resolveWorkspaceDestination(input.workspaceRoot, change.path)),
        { recursive: true },
      );
    }
  }

  const operations: AuthorizedWriteOperation[] = [];
  try {
    for (const change of prepared.changes) {
      if (change.kind === "delete") {
        operations.push({
          authorization: bindExistingFileAuthorization({
            operation: "delete",
            projectId: input.projectId,
            nodeId: input.nodeId,
            workspaceRoot: input.workspaceRoot,
            relativePath: change.path,
          }),
          beforeBytes: change.beforeBytes!,
        });
        continue;
      }
      if (change.beforeText === null) {
        operations.push({
          authorization: bindCreateAuthorization({
            projectId: input.projectId,
            nodeId: input.nodeId,
            workspaceRoot: input.workspaceRoot,
            relativePath: change.path,
          }),
          afterBytes: change.afterBytes!,
        });
        continue;
      }
      operations.push({
        authorization: bindExistingFileAuthorization({
          operation: "modify",
          projectId: input.projectId,
          nodeId: input.nodeId,
          workspaceRoot: input.workspaceRoot,
          relativePath: change.path,
        }),
        beforeBytes: change.beforeBytes!,
        afterBytes: change.afterBytes!,
      });
    }
  } catch (error) {
    return {
      ok: false,
      isError: true,
      content: error instanceof Error ? error.message : String(error),
      prepared: prepared.changes,
    };
  }

  mkdirSync(input.projectOSRoot, { recursive: true });
  const kernel = input.kernel ?? new RecoverableWriteTransactionKernel();
  const result = await kernel.execute({
    runId: input.runId,
    projectId: input.projectId,
    workspaceRoot: input.workspaceRoot,
    projectOSRoot: input.projectOSRoot,
    restoreAuthority: { kind: "project_api" },
    operations,
  });

  const fileDiffs = prepared.changes.map((change) =>
    toFileDiff(change, result.backupId),
  );

  if (result.outcome !== "committed") {
    return {
      ok: false,
      isError: true,
      content: `Atomic multi-file write failed (${result.outcome})`,
      backupId: result.backupId,
      fileDiffs,
      prepared: prepared.changes,
      data: {
        outcome: result.outcome,
        backupId: result.backupId,
        filesChanged: result.filesChanged,
      },
    };
  }

  const summary = {
    ok: true,
    changed: true,
    backupId: result.backupId,
    filesChanged: prepared.changes.map((c) => c.path),
    editCount: prepared.changes.length,
  };

  return {
    ok: true,
    content: JSON.stringify(summary, null, 2),
    backupId: result.backupId,
    fileDiffs,
    prepared: prepared.changes,
    data: summary,
  };
}
