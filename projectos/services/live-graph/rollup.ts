import type { RunDecision } from "../../contracts/run-state.js";
import type {
  ExecutionOverlay,
  LiveAgentMeta,
  LiveDelegationLink,
  LiveExecutionEdge,
  LiveNodeActivity,
  LiveNodeConflictKind,
  LiveNodePhase,
  LiveNodeSummary,
} from "../../contracts/live-graph.js";
import { detectConflictKind, summarizeActivitiesForNode } from "./overlay.js";

export interface NodeHierarchyNode {
  id: string;
  parentId?: string | null;
}

export interface NodeHierarchy {
  parentById: Map<string, string | null>;
  childrenById: Map<string, string[]>;
  getDescendantIds(nodeId: string): string[];
  getAncestorIds(nodeId: string): string[];
  findNearestVisibleAncestor(
    nodeId: string,
    visibleIds: ReadonlySet<string>,
  ): string | null;
}

export function buildNodeHierarchy(
  nodes: readonly NodeHierarchyNode[],
): NodeHierarchy {
  const parentById = new Map<string, string | null>();
  const childrenById = new Map<string, string[]>();

  for (const node of nodes) {
    const parent = node.parentId ?? null;
    parentById.set(node.id, parent);
    if (parent) {
      const list = childrenById.get(parent) ?? [];
      list.push(node.id);
      childrenById.set(parent, list);
    }
  }

  const descendantCache = new Map<string, string[]>();

  function getDescendantIds(nodeId: string): string[] {
    const cached = descendantCache.get(nodeId);
    if (cached) return cached;
    const result: string[] = [];
    const visited = new Set<string>([nodeId]);
    const stack = [...(childrenById.get(nodeId) ?? [])];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (visited.has(current)) continue;
      visited.add(current);
      result.push(current);
      const kids = childrenById.get(current);
      if (kids) {
        for (const kid of kids) stack.push(kid);
      }
    }
    descendantCache.set(nodeId, result);
    return result;
  }

  function getAncestorIds(nodeId: string): string[] {
    const ancestors: string[] = [];
    const visited = new Set<string>([nodeId]);
    let current = parentById.get(nodeId) ?? null;
    while (current && !visited.has(current)) {
      visited.add(current);
      ancestors.push(current);
      current = parentById.get(current) ?? null;
    }
    return ancestors;
  }

  function findNearestVisibleAncestor(
    nodeId: string,
    visibleIds: ReadonlySet<string>,
  ): string | null {
    if (visibleIds.has(nodeId)) return nodeId;
    const visited = new Set<string>([nodeId]);
    let current = parentById.get(nodeId) ?? null;
    while (current && !visited.has(current)) {
      if (visibleIds.has(current)) return current;
      visited.add(current);
      current = parentById.get(current) ?? null;
    }
    return null;
  }

  return {
    parentById,
    childrenById,
    getDescendantIds,
    getAncestorIds,
    findNearestVisibleAncestor,
  };
}

/** Collect all deduplicated activities on a node and all of its C4 descendants. */
export function listSubtreeActivities(
  overlay: ExecutionOverlay | null | undefined,
  nodeId: string,
  hierarchy?: NodeHierarchy | null,
): { activities: LiveNodeActivity[]; isRolledUp: boolean } {
  if (!overlay) return { activities: [], isRolledUp: false };
  const directIds = overlay.activityIdsByNodeId[nodeId] ?? [];
  const seen = new Set<string>(directIds);
  let isRolledUp = false;

  if (hierarchy) {
    for (const descId of hierarchy.getDescendantIds(nodeId)) {
      const descIds = overlay.activityIdsByNodeId[descId];
      if (!descIds || descIds.length === 0) continue;
      for (const id of descIds) {
        if (!seen.has(id)) {
          seen.add(id);
          isRolledUp = true;
        }
      }
    }
  }

  const activities = [...seen]
    .map((id) => overlay.activitiesById[id])
    .filter((item): item is LiveNodeActivity => Boolean(item))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  return { activities, isRolledUp };
}

/** Summarize node live activity including C4 descendant roll-up and pending decisions. */
export function summarizeNodeLiveActivityRolledUp(
  overlay: ExecutionOverlay | null | undefined,
  nodeId: string,
  hierarchy: NodeHierarchy | null | undefined,
  decisions: readonly RunDecision[] = [],
): LiveNodeSummary | null {
  const scopeIds = new Set<string>([
    nodeId,
    ...(hierarchy ? hierarchy.getDescendantIds(nodeId) : []),
  ]);
  const waiting = decisions.filter(
    (decision) =>
      decision.status === "pending" &&
      Boolean(decision.nodeId) &&
      scopeIds.has(decision.nodeId!),
  );

  const current = overlay
    ? (() => {
        const { activities, isRolledUp } = listSubtreeActivities(
          overlay,
          nodeId,
          hierarchy,
        );
        return summarizeActivitiesForNode(overlay, nodeId, activities, {
          isRolledUp,
        });
      })()
    : null;

  if (waiting.length === 0) return current;
  const oldest = [...waiting].sort((left, right) =>
    left.createdAt.localeCompare(right.createdAt),
  )[0]!;
  return {
    nodeId,
    primaryKind: "waiting",
    primaryStatus: "running",
    activeCount: current?.activeCount ?? 0,
    totalCount: (current?.totalCount ?? 0) + waiting.length,
    label: oldest.question.slice(0, 120),
    agentLabels: current?.agentLabels ?? [],
    ...(current?.hasConflict
      ? { hasConflict: true, conflictKind: current.conflictKind }
      : {}),
    ...(current?.isRolledUp ? { isRolledUp: true } : {}),
    ...(current?.rolledUpFileCount
      ? { rolledUpFileCount: current.rolledUpFileCount }
      : {}),
    ...(current?.plannedCount ? { plannedCount: current.plannedCount } : {}),
    ...(current?.totalEditCount
      ? {
          completedEditCount: current.completedEditCount ?? 0,
          totalEditCount: current.totalEditCount,
        }
      : {}),
    ...(current?.verificationStatus
      ? { verificationStatus: current.verificationStatus }
      : {}),
    phase: current?.phase ?? "plan",
  };
}

/**
 * Project execution edges onto the nearest visible C4 ancestor nodes.
 * Drops internal self-loops (both endpoints inside the same visible ancestor)
 * and deduplicates parallel edges of the same kind.
 */
export function rollupExecutionEdgesToVisible(
  edges: readonly LiveExecutionEdge[],
  visibleIds: ReadonlySet<string>,
  hierarchy: NodeHierarchy | null | undefined,
): LiveExecutionEdge[] {
  const merged = new Map<string, LiveExecutionEdge>();
  for (const edge of edges) {
    const source = hierarchy
      ? hierarchy.findNearestVisibleAncestor(edge.sourceNodeId, visibleIds)
      : visibleIds.has(edge.sourceNodeId)
        ? edge.sourceNodeId
        : null;
    const target = hierarchy
      ? hierarchy.findNearestVisibleAncestor(edge.targetNodeId, visibleIds)
      : visibleIds.has(edge.targetNodeId)
        ? edge.targetNodeId
        : null;
    if (!source || !target || source === target) continue;

    const key = `${edge.kind}:${source}->${target}:${edge.inferred ? "inf" : "ev"}`;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, {
        ...edge,
        id: source === edge.sourceNodeId && target === edge.targetNodeId
          ? edge.id
          : `rollup:${key}`,
        sourceNodeId: source,
        targetNodeId: target,
        sourceActivityIds: [...edge.sourceActivityIds],
      });
    } else {
      const combined = new Set([
        ...existing.sourceActivityIds,
        ...edge.sourceActivityIds,
      ]);
      merged.set(key, {
        ...existing,
        sourceActivityIds: [...combined],
      });
    }
  }
  return [...merged.values()];
}

/**
 * Merge multiple independent root-run ExecutionOverlays (e.g. concurrent chat sessions
 * in the same workspace) into one unified read-only overlay with non-colliding agent labels.
 */
export function mergeExecutionOverlays(
  overlays: readonly (ExecutionOverlay | null | undefined)[],
): ExecutionOverlay | null {
  const valid = overlays.filter((item): item is ExecutionOverlay =>
    Boolean(item),
  );
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0]!;

  // Deduplicate by root runId, keeping the most recently updated snapshot.
  const byRoot = new Map<string, ExecutionOverlay>();
  for (const overlay of valid) {
    const prev = byRoot.get(overlay.runId);
    if (!prev || overlay.updatedAt >= prev.updatedAt) {
      byRoot.set(overlay.runId, overlay);
    }
  }
  const ordered = [...byRoot.values()].sort((a, b) =>
    a.updatedAt.localeCompare(b.updatedAt),
  );
  if (ordered.length === 1) return ordered[0]!;

  const primary = ordered[ordered.length - 1]!;
  const runIds = new Set<string>();
  const childRunParentById: Record<string, string> = {};
  const agentLabelByRunId: Record<string, string> = {};
  const agentMetaByRunId: Record<string, LiveAgentMeta> = {};
  const plannedPathsByRunId: Record<string, string[]> = {};
  const delegationById = new Map<string, LiveDelegationLink>();
  const activitiesById: Record<string, LiveNodeActivity> = {};
  const activityIdsByNodeId: Record<string, string[]> = {};
  const unmappedSet = new Set<string>();
  const seenEventIds = new Set<string>();

  const usedLabels = new Set<string>();
  let nextAgentSeq = 1;
  function allocateLabel(preferred: string | undefined): string {
    if (preferred && !usedLabels.has(preferred)) {
      usedLabels.add(preferred);
      return preferred;
    }
    while (usedLabels.has(`A${nextAgentSeq}`)) {
      nextAgentSeq += 1;
    }
    const label = `A${nextAgentSeq}`;
    usedLabels.add(label);
    nextAgentSeq += 1;
    return label;
  }

  for (const overlay of ordered) {
    for (const runId of overlay.runIds) {
      runIds.add(runId);
      if (!agentLabelByRunId[runId]) {
        agentLabelByRunId[runId] = allocateLabel(overlay.agentLabelByRunId[runId]);
      }
    }
    for (const [child, parent] of Object.entries(overlay.childRunParentById)) {
      childRunParentById[child] = parent;
    }
    if (overlay.agentMetaByRunId) {
      for (const [runId, meta] of Object.entries(overlay.agentMetaByRunId)) {
        agentMetaByRunId[runId] = meta;
      }
    }
    if (overlay.plannedPathsByRunId) {
      for (const [runId, paths] of Object.entries(overlay.plannedPathsByRunId)) {
        plannedPathsByRunId[runId] = [
          ...new Set([...(plannedPathsByRunId[runId] ?? []), ...paths]),
        ];
      }
    }
    for (const link of overlay.delegationLinks) {
      delegationById.set(link.id, link);
    }
    for (const [id, activity] of Object.entries(overlay.activitiesById)) {
      const remappedLabel =
        agentMetaByRunId[activity.runId]?.label ??
        agentLabelByRunId[activity.runId] ??
        activity.agentId;
      activitiesById[id] = {
        ...activity,
        ...(remappedLabel ? { agentId: remappedLabel } : {}),
      };
    }
    for (const [nodeId, ids] of Object.entries(overlay.activityIdsByNodeId)) {
      activityIdsByNodeId[nodeId] = [
        ...new Set([...(activityIdsByNodeId[nodeId] ?? []), ...ids]),
      ];
    }
    for (const id of overlay.unmappedActivityIds) {
      unmappedSet.add(id);
    }
    for (const eventId of overlay.seenEventIds) {
      seenEventIds.add(eventId);
    }
  }

  return {
    runId: primary.runId,
    runIds: [...runIds],
    childRunParentById,
    agentLabelByRunId,
    ...(Object.keys(agentMetaByRunId).length > 0 ? { agentMetaByRunId } : {}),
    ...(Object.keys(plannedPathsByRunId).length > 0
      ? { plannedPathsByRunId }
      : {}),
    delegationLinks: [...delegationById.values()],
    ...(primary.verificationNarrative
      ? { verificationNarrative: primary.verificationNarrative }
      : {}),
    updatedAt: primary.updatedAt,
    activitiesById,
    activityIdsByNodeId,
    unmappedActivityIds: [...unmappedSet],
    seenEventIds: [...seenEventIds],
  };
}

export interface LiveOverlayConflict {
  nodeId: string;
  kind: LiveNodeConflictKind;
  runIds: string[];
  agentLabels: string[];
  paths: string[];
}

export function detectOverlayConflicts(
  overlay: ExecutionOverlay | null | undefined,
): LiveOverlayConflict[] {
  if (!overlay) return [];
  const conflicts: LiveOverlayConflict[] = [];
  for (const [nodeId, ids] of Object.entries(overlay.activityIdsByNodeId)) {
    const activities = ids
      .map((id) => overlay.activitiesById[id])
      .filter((item): item is LiveNodeActivity => Boolean(item));
    const kind = detectConflictKind(activities);
    if (!kind) continue;
    const running = activities.filter(
      (a) =>
        a.status === "running" &&
        (a.kind === "editing" || a.kind === "creating" || a.kind === "reading"),
    );
    const runIds = [...new Set(running.map((a) => a.runId))];
    const agentLabels = [
      ...new Set(
        runIds.map(
          (runId) =>
            overlay.agentMetaByRunId?.[runId]?.label ??
            overlay.agentLabelByRunId[runId] ??
            runId.slice(0, 6),
        ),
      ),
    ];
    const paths = [
      ...new Set(
        running.map((a) => a.path).filter((p): p is string => Boolean(p)),
      ),
    ];
    conflicts.push({ nodeId, kind, runIds, agentLabels, paths });
  }
  return conflicts;
}

export interface LiveRunSummary {
  runId: string;
  rootRunId: string;
  parentRunId?: string;
  label: string;
  role?: string;
  title?: string;
  sessionId?: string;
  status: "running" | "needs_approval" | "error" | "complete";
  phase: LiveNodePhase;
  activeCount: number;
  editedCount: number;
  completedEditCount: number;
  plannedCount: number;
  nodeIds: string[];
  hasConflict: boolean;
  updatedAt: string;
}

export function listActiveRunSummaries(
  overlay: ExecutionOverlay | null | undefined,
): LiveRunSummary[] {
  if (!overlay) return [];
  const conflicts = detectOverlayConflicts(overlay);
  const conflictingRuns = new Set(conflicts.flatMap((c) => c.runIds));

  function resolveRoot(runId: string): string {
    let current = runId;
    const visited = new Set<string>([current]);
    while (overlay!.childRunParentById[current]) {
      const parent = overlay!.childRunParentById[current]!;
      if (visited.has(parent)) break;
      visited.add(parent);
      current = parent;
    }
    return current;
  }

  const summaries: LiveRunSummary[] = [];
  for (const runId of overlay.runIds) {
    const activities = Object.values(overlay.activitiesById).filter(
      (a) => a.runId === runId,
    );
    const running = activities.filter((a) => a.status === "running");
    const hasApproval = running.some((a) => a.kind === "needs_approval");
    const hasError = activities.some(
      (a) => a.status === "error" || a.kind === "failed",
    );

    const editedPaths = new Set<string>();
    const completedEditPaths = new Set<string>();
    const plannedPaths = new Set<string>(
      overlay.plannedPathsByRunId?.[runId] ?? [],
    );
    const nodeIds = new Set<string>();
    let latestTs = overlay.updatedAt;

    for (const a of activities) {
      if (a.completedAt && a.completedAt > latestTs) latestTs = a.completedAt;
      else if (a.startedAt > latestTs) latestTs = a.startedAt;
      for (const nid of a.nodeIds) nodeIds.add(nid);
      if (a.kind === "planned" && a.path) plannedPaths.add(a.path);
      if ((a.kind === "editing" || a.kind === "creating") && a.path) {
        editedPaths.add(a.path);
        if (a.status === "complete") completedEditPaths.add(a.path);
      }
    }

    const meta = overlay.agentMetaByRunId?.[runId];
    const baseLabel = overlay.agentLabelByRunId[runId] ?? runId.slice(0, 6);
    const label = meta?.label ?? baseLabel;
    const status: LiveRunSummary["status"] = hasApproval
      ? "needs_approval"
      : running.length > 0
        ? "running"
        : hasError
          ? "error"
          : "complete";

    const phase: LiveNodePhase =
      status === "error"
        ? "failed"
        : running.some((a) => a.kind === "running_tests")
          ? "verify"
          : running.some((a) => a.kind === "editing" || a.kind === "creating")
            ? "edit"
            : running.some((a) => a.kind === "reading")
              ? "read"
              : status === "complete" && editedPaths.size > 0
                ? "done"
                : plannedPaths.size > 0 && editedPaths.size === 0
                  ? "plan"
                  : "read";

    summaries.push({
      runId,
      rootRunId: resolveRoot(runId),
      ...(overlay.childRunParentById[runId]
        ? { parentRunId: overlay.childRunParentById[runId] }
        : {}),
      label,
      ...(meta?.role ? { role: meta.role } : {}),
      ...(meta?.title ? { title: meta.title } : {}),
      ...(meta?.sessionId ? { sessionId: meta.sessionId } : {}),
      status,
      phase,
      activeCount: running.length,
      editedCount: editedPaths.size,
      completedEditCount: completedEditPaths.size,
      plannedCount: plannedPaths.size,
      nodeIds: [...nodeIds],
      hasConflict: conflictingRuns.has(runId),
      updatedAt: latestTs,
    });
  }

  // Sort: running / needs_approval first, then roots before children, then newest.
  const rank = (s: LiveRunSummary["status"]): number => {
    if (s === "needs_approval") return 0;
    if (s === "running") return 1;
    if (s === "error") return 2;
    return 3;
  };
  return summaries.sort((a, b) => {
    const byStatus = rank(a.status) - rank(b.status);
    if (byStatus !== 0) return byStatus;
    if (a.rootRunId === b.rootRunId) {
      if (!a.parentRunId && b.parentRunId) return -1;
      if (a.parentRunId && !b.parentRunId) return 1;
    }
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

/** Return planned paths in this node's subtree that have not yet been edited/created. */
export function listSubtreePlannedPaths(
  overlay: ExecutionOverlay | null | undefined,
  nodeId: string,
  hierarchy?: NodeHierarchy | null,
): string[] {
  const { activities } = listSubtreeActivities(overlay, nodeId, hierarchy);
  const edited = new Set<string>();
  const planned = new Set<string>();
  for (const a of activities) {
    if (!a.path) continue;
    if (a.kind === "editing" || a.kind === "creating") edited.add(a.path);
    else if (a.kind === "planned") planned.add(a.path);
  }
  return [...planned].filter((p) => !edited.has(p)).sort();
}
