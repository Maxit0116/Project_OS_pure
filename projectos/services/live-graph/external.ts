import type { ExecutionOverlay } from "../../contracts/live-graph.js";
import {
  applyAgentRunEventToOverlay,
  emptyExecutionOverlay,
  setAgentMetaOnOverlay,
} from "./overlay.js";
import type { LiveGraphFileIndexEntry } from "./path-map.js";

export interface ParsedDiffPath {
  path: string;
  operation: "create" | "modify" | "delete";
}

/**
 * Parse changed workspace-relative file paths from a unified diff (e.g. `git diff`).
 * Pure helper used to project external / isolated git worktree edits onto Live Graph.
 */
export function parseUnifiedDiffPaths(diffText: string): ParsedDiffPath[] {
  if (!diffText.trim()) return [];
  const lines = diffText.split(/\r?\n/);
  const byPath = new Map<string, ParsedDiffPath["operation"]>();
  let currentOld: string | null = null;

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      currentOld = null;
      continue;
    }
    if (line.startsWith("--- ")) {
      currentOld = line.slice(4).trim();
      continue;
    }
    if (line.startsWith("+++ ")) {
      const rawNew = line.slice(4).trim();
      if (rawNew === "/dev/null") {
        if (currentOld && currentOld !== "/dev/null") {
          const cleaned = stripDiffPrefix(currentOld);
          if (cleaned) byPath.set(cleaned, "delete");
        }
        continue;
      }
      const cleaned = stripDiffPrefix(rawNew);
      if (!cleaned) continue;
      const op: ParsedDiffPath["operation"] =
        currentOld === "/dev/null" ? "create" : "modify";
      byPath.set(cleaned, op);
    }
  }

  return [...byPath.entries()].map(([path, operation]) => ({ path, operation }));
}

function stripDiffPrefix(raw: string): string {
  const withoutTab = raw.split("\t")[0] ?? raw;
  const unquoted = withoutTab.replace(/^"|"$/g, "");
  return unquoted.replace(/^[ab]\//, "").replace(/^\/+/, "");
}

export interface WorktreeOverlaySource {
  id: string;
  branch: string;
  createdAt: string;
}

/**
 * Build a read-only ExecutionOverlay representing uncommitted edits inside an active
 * isolated agent git worktree so it appears on Function Map alongside in-app runs
 * and participates in concurrent conflict detection.
 */
export function buildWorktreeOverlay(
  worktree: WorktreeOverlaySource,
  diffText: string,
  fileIndex: readonly LiveGraphFileIndexEntry[],
  updatedAt = new Date().toISOString(),
): ExecutionOverlay | null {
  const files = parseUnifiedDiffPaths(diffText);
  if (files.length === 0) return null;

  const runId = `worktree:${worktree.id}`;
  const shortBranch = worktree.branch.split("/").pop() || worktree.branch;
  let overlay = emptyExecutionOverlay(runId, updatedAt);
  overlay = setAgentMetaOnOverlay(overlay, runId, {
    label: `wt:${shortBranch}`.slice(0, 20),
    role: "worktree",
    title: worktree.branch,
  });

  overlay = applyAgentRunEventToOverlay(
    overlay,
    {
      eventId: `wt_diff_${worktree.id}_${files.length}`,
      runId,
      timestamp: worktree.createdAt || updatedAt,
      type: "diff_proposed",
      payload: {
        files: files.map((file) => ({
          path: file.path,
          operation: file.operation,
        })),
      },
    },
    fileIndex,
  );

  return {
    ...overlay,
    updatedAt,
  };
}
