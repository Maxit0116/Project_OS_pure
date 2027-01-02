import type { AgentRunEvent } from "../../contracts/events.js";
import type {
  ExecutionOverlay,
  LiveAgentMeta,
  LiveDelegationLink,
  LiveNodeActivity,
  LiveNodeActivityKind,
  LiveNodeActivityStatus,
  LiveNodeConflictKind,
  LiveNodePhase,
  LiveNodeSummary,
  LiveVerificationNarrative,
} from "../../contracts/live-graph.js";
import {
  fileLabel,
  resolvePathToNodeIds,
  type LiveGraphFileIndexEntry,
} from "./path-map.js";

const RUNNING_PRIORITY: Record<LiveNodeActivityKind, number> = {
  failed: 100,
  needs_approval: 90,
  editing: 80,
  creating: 75,
  running_tests: 70,
  reading: 60,
  waiting: 50,
  planned: 30,
  completed: 10,
};

export function emptyExecutionOverlay(
  runId: string,
  updatedAt = new Date().toISOString(),
): ExecutionOverlay {
  return {
    runId,
    runIds: [runId],
    childRunParentById: {},
    agentLabelByRunId: { [runId]: "A1" },
    delegationLinks: [],
    updatedAt,
    activitiesById: {},
    activityIdsByNodeId: {},
    unmappedActivityIds: [],
    seenEventIds: [],
  };
}

export function rebuildExecutionOverlay(
  events: readonly AgentRunEvent[],
  fileIndex: readonly LiveGraphFileIndexEntry[],
  runId?: string,
): ExecutionOverlay | null {
  let overlay: ExecutionOverlay | null = null;
  for (const event of events) {
    if (runId) {
      const known =
        event.runId === runId ||
        (overlay?.runIds.includes(event.runId) ?? false);
      if (!known) continue;
    }
    overlay = applyAgentRunEventToOverlay(
      overlay ?? emptyExecutionOverlay(runId ?? event.runId, event.timestamp),
      event,
      fileIndex,
    );
  }
  return overlay;
}

/**
 * Re-resolve activity paths against an updated fileIndex (architecture promotion).
 * Does not change layout — only remaps nodeIds / unmapped lists.
 */
export function remapExecutionOverlay(
  overlay: ExecutionOverlay,
  fileIndex: readonly LiveGraphFileIndexEntry[],
): ExecutionOverlay {
  const activitiesById: Record<string, LiveNodeActivity> = {};
  const activityIdsByNodeId: Record<string, string[]> = {};
  const unmappedActivityIds: string[] = [];

  for (const [id, activity] of Object.entries(overlay.activitiesById)) {
    // Paths re-resolve against the new index (architecture promotion).
    // Explicit node pins without a path (e.g. planner targets) stay as-is.
    const nodeIds = activity.path
      ? resolvePathToNodeIds(activity.path, fileIndex)
      : activity.nodeIds;
    const nextActivity: LiveNodeActivity = { ...activity, nodeIds };
    activitiesById[id] = nextActivity;
    if (nodeIds.length === 0) {
      unmappedActivityIds.push(id);
    } else {
      for (const nodeId of nodeIds) {
        activityIdsByNodeId[nodeId] = uniqueStrings([
          ...(activityIdsByNodeId[nodeId] ?? []),
          id,
        ]);
      }
    }
  }

  const delegationLinks = overlay.delegationLinks.map((link) => {
    let targetNodeId =
      link.targetNodeId && nodeExistsInIndex(link.targetNodeId, fileIndex)
        ? link.targetNodeId
        : undefined;
    const sourceNodeId =
      link.sourceNodeId && nodeExistsInIndex(link.sourceNodeId, fileIndex)
        ? link.sourceNodeId
        : undefined;
    // Promote: child activity path now maps after fileIndex refresh.
    if (!targetNodeId) {
      const childActivity = Object.values(activitiesById).find(
        (item) =>
          item.runId === link.childRunId &&
          item.nodeIds.length > 0 &&
          (link.taskId ? item.taskId === link.taskId : true),
      );
      targetNodeId = childActivity?.nodeIds[0];
    }
    return stripUndefinedNodes({
      ...link,
      ...(sourceNodeId ? { sourceNodeId } : {}),
      ...(targetNodeId ? { targetNodeId } : {}),
    });
  });

  return {
    ...overlay,
    activitiesById,
    activityIdsByNodeId,
    unmappedActivityIds: uniqueStrings(unmappedActivityIds),
    delegationLinks,
  };
}

/**
 * Incremental Graph State Adapter: map one AgentRunEvent into the overlay.
 * Dedupes by eventId. Child/sibling runIds merge into the same session overlay
 * (store clears overlay when the user starts a brand-new root run).
 */
export function applyAgentRunEventToOverlay(
  overlay: ExecutionOverlay,
  event: AgentRunEvent,
  fileIndex: readonly LiveGraphFileIndexEntry[],
): ExecutionOverlay {
  if (overlay.seenEventIds.includes(event.eventId)) {
    return overlay;
  }

  let next = registerRunOnOverlay(overlay, event.runId, event.timestamp);
  next = {
    ...next,
    seenEventIds: [...next.seenEventIds, event.eventId],
    updatedAt: event.timestamp,
  };

  if (event.type === "run_started") {
    // Root restart: wipe. Child/sibling start: keep siblings.
    if (event.runId === overlay.runId) {
      return {
        ...emptyExecutionOverlay(event.runId, event.timestamp),
        seenEventIds: [event.eventId],
      };
    }
    return next;
  }

  if (
    event.type === "run_completed" ||
    event.type === "run_cancelled" ||
    event.type === "run_interrupted"
  ) {
    const terminal: LiveNodeActivityStatus =
      event.type === "run_completed" ? "complete" : "error";
    // Root session cancel/interrupt settles all agents; otherwise only that run.
    const onlyRunId =
      event.runId === next.runId &&
      (event.type === "run_cancelled" || event.type === "run_interrupted")
        ? undefined
        : event.runId;
    return settleRunningActivities(next, event.timestamp, terminal, onlyRunId);
  }

  if (event.type === "plan_created") {
    return applyPlanCreated(next, event, fileIndex);
  }

  if (event.type === "task_delegated") {
    return applyTaskDelegated(next, event, fileIndex);
  }

  if (event.type === "child_run_started") {
    const childRunId = event.payload.childRunId;
    const withChild = registerRunOnOverlay(next, childRunId, event.timestamp);
    const activitiesById = { ...withChild.activitiesById };
    let updated = false;
    for (const [id, activity] of Object.entries(activitiesById)) {
      if (
        activity.runId === childRunId &&
        activity.kind === "waiting" &&
        activity.status === "running"
      ) {
        activitiesById[id] = {
          ...activity,
          kind: "reading",
          sourceEventIds: uniqueStrings([
            ...activity.sourceEventIds,
            event.eventId,
          ]),
        };
        updated = true;
      }
    }
    return updated ? { ...withChild, activitiesById } : withChild;
  }

  if (event.type === "child_run_completed") {
    const terminal: LiveNodeActivityStatus =
      event.payload.status === "error" ? "error" : "complete";
    return settleRunningActivities(
      next,
      event.timestamp,
      terminal,
      event.payload.childRunId,
    );
  }

  if (event.type === "child_run_outcome") {
    const terminal: LiveNodeActivityStatus =
      event.payload.status === "applied" ? "complete" : "error";
    return settleRunningActivities(
      next,
      event.timestamp,
      terminal,
      event.payload.childRunId,
    );
  }

  if (event.type === "file_read") {
    const status: LiveNodeActivityStatus =
      event.payload.status === "ok" ? "complete" : "error";
    const kind: LiveNodeActivityKind =
      status === "error" ? "failed" : "reading";
    return upsertPathActivity(next, {
      runId: event.runId,
      path: event.payload.path,
      kind,
      status,
      eventId: event.eventId,
      timestamp: event.timestamp,
      fileIndex,
      phaseId: event.phaseId,
    });
  }

  if (event.type === "context_assembled") {
    let current = next;
    for (const file of event.payload.files) {
      if (file.disposition === "omitted") continue;
      current = upsertPathActivity(current, {
        runId: event.runId,
        path: file.path,
        kind: "reading",
        status: "complete",
        eventId: event.eventId,
        timestamp: event.timestamp,
        fileIndex,
        phaseId: event.phaseId,
      });
    }
    return current;
  }

  if (event.type === "context_attached") {
    let current = next;
    for (const file of event.payload.autoFiles) {
      if (file.disposition === "omitted") continue;
      current = upsertPathActivity(current, {
        runId: event.runId,
        path: file.path,
        kind: "reading",
        status: "complete",
        eventId: event.eventId,
        timestamp: event.timestamp,
        fileIndex,
        phaseId: event.phaseId,
      });
    }
    return current;
  }

  if (event.type === "diff_proposed") {
    let current = next;
    for (const file of event.payload.files) {
      const kind: LiveNodeActivityKind =
        file.operation === "create" ? "creating" : "editing";
      // Proposal is not apply — keep running until apply_result or run terminal.
      current = upsertPathActivity(current, {
        runId: event.runId,
        path: file.path,
        kind,
        status: "running",
        eventId: event.eventId,
        timestamp: event.timestamp,
        fileIndex,
        phaseId: event.phaseId,
      });
    }
    return current;
  }

  if (event.type === "apply_result") {
    const status: LiveNodeActivityStatus =
      event.payload.outcome === "applied" ? "complete" : "error";
    const kind: LiveNodeActivityKind =
      status === "error" ? "failed" : "editing";
    let current = next;
    for (const path of event.payload.filesWritten) {
      current = upsertPathActivity(current, {
        runId: event.runId,
        path,
        kind,
        status,
        eventId: event.eventId,
        timestamp: event.timestamp,
        fileIndex,
        phaseId: event.phaseId,
        preferKinds: ["editing", "creating", "failed"],
      });
    }
    return current;
  }

  if (
    event.type === "step_started" &&
    event.step &&
    isVerifyStepKind(event.step.kind)
  ) {
    const editedNodeIds = collectEditedNodeIdsForRunTree(next, event.runId);
    return upsertPathActivity(next, {
      runId: event.runId,
      path: undefined,
      kind: "running_tests",
      status: "running",
      eventId: event.eventId,
      timestamp: event.timestamp,
      fileIndex,
      phaseId: event.step.id,
      labelOverride: event.step.label.slice(0, 80) || "verification",
      ...(editedNodeIds.length > 0 ? { forceNodeIds: editedNodeIds } : {}),
    });
  }

  if (
    event.type === "step_completed" &&
    event.step &&
    isVerifyStepKind(event.step.kind)
  ) {
    return settleRunningVerificationActivities(next, event.runId, event.timestamp);
  }

  if (event.type === "verification_result") {
    const status: LiveNodeActivityStatus =
      event.payload.status === "passed"
        ? "complete"
        : event.payload.status === "failed"
          ? "error"
          : "complete";
    const kind: LiveNodeActivityKind =
      status === "error" ? "failed" : "running_tests";
    const label =
      event.payload.command?.trim() ||
      event.payload.summary?.trim() ||
      "verification";
    const narrative: LiveVerificationNarrative = {
      runId: event.runId,
      status: event.payload.status,
      ...(event.payload.reason ? { reason: event.payload.reason } : {}),
      ...(event.payload.evidenceId ? { evidenceId: event.payload.evidenceId } : {}),
      ...(event.payload.summary ? { summary: event.payload.summary } : {}),
      ...(event.payload.command ? { command: event.payload.command } : {}),
    };
    const withNarrative: ExecutionOverlay = {
      ...settleRunningVerificationActivities(next, event.runId, event.timestamp),
      verificationNarrative: narrative,
    };
    // Attach verification result to nodes edited/created by this run (or its children)
    // so verification status shows directly on affected nodes instead of only unmapped.
    const editedNodeIds = collectEditedNodeIdsForRunTree(withNarrative, event.runId);
    return upsertPathActivity(withNarrative, {
      runId: event.runId,
      path: undefined,
      kind,
      status,
      eventId: event.eventId,
      timestamp: event.timestamp,
      fileIndex,
      phaseId: event.phaseId,
      labelOverride: label.slice(0, 80),
      ...(editedNodeIds.length > 0 ? { forceNodeIds: editedNodeIds } : {}),
    });
  }

  if (event.type === "proposal_validation_result") {
    if (event.payload.verdict === "invalid") {
      return upsertPathActivity(next, {
        runId: event.runId,
        path: event.payload.path,
        kind: "failed",
        status: "error",
        eventId: event.eventId,
        timestamp: event.timestamp,
        fileIndex,
        phaseId: event.phaseId,
        labelOverride: `${fileLabel(event.payload.path)}: ${event.payload.summary}`.slice(0, 80),
      });
    }
    return next;
  }

  if (event.type === "batch_validation_result") {
    if (event.payload.verdict === "invalid") {
      let current = next;
      for (const task of event.payload.tasks) {
        if (task.status === "inconsistent") {
          current = upsertPathActivity(current, {
            runId: task.childRunId,
            path: task.path,
            kind: "failed",
            status: "error",
            eventId: event.eventId,
            timestamp: event.timestamp,
            fileIndex,
            phaseId: task.taskId,
            labelOverride: `${fileLabel(task.path)}: batch invalid`.slice(0, 80),
          });
        }
      }
      return current;
    }
    return next;
  }

  if (event.type === "mcp_tool_call") {
    const isError = event.payload.status !== "completed";
    return upsertPathActivity(next, {
      runId: event.runId,
      path: undefined,
      kind: isError ? "failed" : "reading",
      status: isError ? "error" : "complete",
      eventId: event.eventId,
      timestamp: event.timestamp,
      fileIndex,
      phaseId: event.phaseId,
      labelOverride: `${event.payload.serverId}:${event.payload.toolName}`.slice(0, 80),
    });
  }

  if (event.type === "edit_plan_created") {
    const withPlan = recordPlannedPaths(next, event.runId, [event.payload.path]);
    return upsertPathActivity(withPlan, {
      runId: event.runId,
      path: event.payload.path,
      kind: "planned",
      status: "complete",
      eventId: event.eventId,
      timestamp: event.timestamp,
      fileIndex,
      phaseId: event.phaseId,
      labelOverride: fileLabel(event.payload.path),
    });
  }

  if (event.type === "tool_policy_decision" && event.payload.decision === "ask") {
    return upsertPathActivity(next, {
      runId: event.runId,
      path: undefined,
      kind: "needs_approval",
      status: "running",
      eventId: event.eventId,
      timestamp: event.timestamp,
      fileIndex,
      phaseId: event.phaseId,
      labelOverride: event.payload.tool.slice(0, 80),
    });
  }

  return next;
}

export function summarizeNodeLiveActivity(
  overlay: ExecutionOverlay | null | undefined,
  nodeId: string,
): LiveNodeSummary | null {
  if (!overlay) return null;
  const ids = overlay.activityIdsByNodeId[nodeId];
  if (!ids || ids.length === 0) return null;

  const activities = ids
    .map((id) => overlay.activitiesById[id])
    .filter((item): item is LiveNodeActivity => Boolean(item));
  return summarizeActivitiesForNode(overlay, nodeId, activities);
}

/** Shared summary computation used by both single-node and rolled-up subtree views. */
export function summarizeActivitiesForNode(
  overlay: ExecutionOverlay,
  nodeId: string,
  activities: readonly LiveNodeActivity[],
  options?: { isRolledUp?: boolean },
): LiveNodeSummary | null {
  if (activities.length === 0) return null;

  const running = activities.filter((item) => item.status === "running");
  const pool = running.length > 0 ? running : activities;
  const primary = [...pool].sort((a, b) => {
    const byKind = RUNNING_PRIORITY[b.kind] - RUNNING_PRIORITY[a.kind];
    if (byKind !== 0) return byKind;
    return b.startedAt.localeCompare(a.startedAt);
  })[0]!;

  const agentLabels = uniqueStrings(
    activities
      .map(
        (item) =>
          overlay.agentMetaByRunId?.[item.runId]?.label ??
          item.agentId ??
          overlay.agentLabelByRunId[item.runId] ??
          undefined,
      )
      .filter((label): label is string => Boolean(label)),
  );

  // Compute edit/create progress by distinct path.
  const editedPaths = new Set<string>();
  const completedEditPaths = new Set<string>();
  const plannedPaths = new Set<string>();
  const touchedPaths = new Set<string>();
  for (const item of activities) {
    if (item.path) touchedPaths.add(item.path);
    if (item.kind === "planned" && item.path) {
      plannedPaths.add(item.path);
    }
    if (
      (item.kind === "editing" || item.kind === "creating") &&
      item.path
    ) {
      editedPaths.add(item.path);
      if (item.status === "complete") {
        completedEditPaths.add(item.path);
      }
    }
  }
  let unstartedPlannedCount = 0;
  for (const p of plannedPaths) {
    if (!editedPaths.has(p)) unstartedPlannedCount += 1;
  }

  // Concurrent multi-run conflict detection.
  const conflictKind = detectConflictKind(activities);

  // Verification status from node activities or matching overlay narrative.
  let verificationStatus: "passed" | "failed" | "not_run" | undefined;
  const narrative = overlay.verificationNarrative;
  const runIdsOnNode = new Set(activities.map((a) => a.runId));
  if (narrative && (editedPaths.size > 0 || runIdsOnNode.has(narrative.runId))) {
    if (editedPaths.size > 0) {
      verificationStatus = narrative.status;
    }
  }
  const hasTestError = activities.some(
    (a) => a.kind === "failed" && !a.path && a.status === "error",
  );
  const hasTestPass = activities.some(
    (a) => a.kind === "running_tests" && a.status === "complete",
  );
  if (hasTestError) verificationStatus = "failed";
  else if (hasTestPass && !verificationStatus) verificationStatus = "passed";

  const phase = deriveNodePhase(activities, primary, verificationStatus, editedPaths.size);

  const summary: LiveNodeSummary = {
    nodeId,
    primaryKind: primary.kind,
    primaryStatus: primary.status,
    activeCount: running.length,
    totalCount: activities.length,
    label: primary.label,
    agentLabels,
    ...(conflictKind ? { hasConflict: true, conflictKind } : {}),
    ...(options?.isRolledUp ? { isRolledUp: true } : {}),
    ...(touchedPaths.size > 0 ? { rolledUpFileCount: touchedPaths.size } : {}),
    ...(unstartedPlannedCount > 0 ? { plannedCount: unstartedPlannedCount } : {}),
    ...(editedPaths.size > 0
      ? {
          completedEditCount: completedEditPaths.size,
          totalEditCount: editedPaths.size,
        }
      : {}),
    ...(verificationStatus ? { verificationStatus } : {}),
    phase,
  };
  return summary;
}

export function detectConflictKind(
  activities: readonly LiveNodeActivity[],
): LiveNodeConflictKind | undefined {
  const activeWriters = new Set<string>();
  const activeReaders = new Set<string>();
  for (const item of activities) {
    if (item.status !== "running") continue;
    if (item.kind === "editing" || item.kind === "creating") {
      activeWriters.add(item.runId);
    } else if (item.kind === "reading") {
      activeReaders.add(item.runId);
    }
  }
  if (activeWriters.size >= 2) return "write_write";
  if (activeWriters.size === 1) {
    const [writer] = activeWriters;
    for (const reader of activeReaders) {
      if (reader !== writer) return "read_write";
    }
  }
  return undefined;
}

function deriveNodePhase(
  activities: readonly LiveNodeActivity[],
  primary: LiveNodeActivity,
  verificationStatus: "passed" | "failed" | "not_run" | undefined,
  editedCount: number,
): LiveNodePhase {
  if (primary.kind === "failed" || primary.status === "error") return "failed";
  if (primary.kind === "running_tests" && primary.status === "running") return "verify";
  if (
    (primary.kind === "editing" || primary.kind === "creating") &&
    primary.status === "running"
  ) {
    return "edit";
  }
  if (primary.kind === "reading" && primary.status === "running") return "read";
  if (primary.kind === "planned" && editedCount === 0) return "plan";
  if (verificationStatus === "passed" && activities.every((a) => a.status !== "running")) {
    return "done";
  }
  if (verificationStatus === "failed") return "failed";
  if (activities.every((a) => a.status !== "running")) {
    return editedCount > 0 ? "done" : "read";
  }
  return "edit";
}

/** Attach richer display metadata (role, scope, title) for a runId on the overlay. */
export function setAgentMetaOnOverlay(
  overlay: ExecutionOverlay,
  runId: string,
  meta: Partial<LiveAgentMeta>,
): ExecutionOverlay {
  const withRun = registerRunOnOverlay(overlay, runId, overlay.updatedAt);
  const existing = withRun.agentMetaByRunId?.[runId];
  const fallbackLabel = withRun.agentLabelByRunId[runId] ?? "A1";
  const nextLabel = meta.label?.trim() || existing?.label || fallbackLabel;
  const nextMeta: LiveAgentMeta = {
    label: nextLabel,
    ...(meta.role ?? existing?.role ? { role: meta.role ?? existing?.role } : {}),
    ...(meta.scopeKind ?? existing?.scopeKind
      ? { scopeKind: meta.scopeKind ?? existing?.scopeKind }
      : {}),
    ...(meta.title ?? existing?.title
      ? { title: (meta.title ?? existing?.title)!.slice(0, 200) }
      : {}),
    ...(meta.sessionId ?? existing?.sessionId
      ? { sessionId: meta.sessionId ?? existing?.sessionId }
      : {}),
  };
  return {
    ...withRun,
    agentMetaByRunId: {
      ...(withRun.agentMetaByRunId ?? {}),
      [runId]: nextMeta,
    },
  };
}

/** Settle running tool-policy needs_approval activities when dismissed/resolved from Graph UI. */
export function settlePendingToolPolicyApprovals(
  overlay: ExecutionOverlay,
  outcome: "complete" | "error",
  timestamp = new Date().toISOString(),
): ExecutionOverlay {
  let changed = false;
  const activitiesById = { ...overlay.activitiesById };
  for (const [id, activity] of Object.entries(activitiesById)) {
    if (activity.kind === "needs_approval" && activity.status === "running") {
      activitiesById[id] = {
        ...activity,
        status: outcome,
        kind: outcome === "error" ? "failed" : "completed",
        completedAt: timestamp,
      };
      changed = true;
    }
  }
  return changed ? { ...overlay, activitiesById, updatedAt: timestamp } : overlay;
}

export function listUnmappedActivities(
  overlay: ExecutionOverlay | null | undefined,
): LiveNodeActivity[] {
  if (!overlay) return [];
  return overlay.unmappedActivityIds
    .map((id) => overlay.activitiesById[id])
    .filter((item): item is LiveNodeActivity => Boolean(item));
}

function applyTaskDelegated(
  overlay: ExecutionOverlay,
  event: Extract<AgentRunEvent, { type: "task_delegated" }>,
  fileIndex: readonly LiveGraphFileIndexEntry[],
): ExecutionOverlay {
  const payload = event.payload;
  const childRunId = payload.childRunId;
  const taskId = payload.taskId;
  const targetNodeId = payload.nodeId;
  const filePath = "filePath" in payload ? payload.filePath : undefined;

  let next = registerRunOnOverlay(overlay, childRunId, event.timestamp);
  next = {
    ...next,
    childRunParentById: {
      ...next.childRunParentById,
      [childRunId]: event.runId,
    },
  };

  const parentSourceNodeId = resolveParentSourceNodeId(next, event.runId, taskId);

  next = upsertPathActivity(next, {
    runId: childRunId,
    path: filePath,
    kind: "waiting",
    status: "running",
    eventId: event.eventId,
    timestamp: event.timestamp,
    fileIndex,
    phaseId: taskId,
    labelOverride: filePath
      ? fileLabel(filePath)
      : `delegate:${targetNodeId}`.slice(0, 80),
    ...(!filePath || resolvePathToNodeIds(filePath, fileIndex).length === 0
      ? { forceNodeIds: [targetNodeId] }
      : {}),
  });

  const waitingId = Object.keys(next.activitiesById).find((id) => {
    const activity = next.activitiesById[id];
    return (
      activity?.runId === childRunId &&
      activity.sourceEventIds.includes(event.eventId)
    );
  });

  const linkId = `deleg:${event.runId}->${childRunId}:${taskId}`;
  const link: LiveDelegationLink = {
    id: linkId,
    parentRunId: event.runId,
    childRunId,
    taskId,
    ...(parentSourceNodeId ? { sourceNodeId: parentSourceNodeId } : {}),
    targetNodeId:
      waitingId && next.activitiesById[waitingId]?.nodeIds[0]
        ? next.activitiesById[waitingId]!.nodeIds[0]
        : targetNodeId,
    sourceActivityIds: waitingId ? [waitingId] : [],
  };

  const delegationLinks = next.delegationLinks.some((item) => item.id === linkId)
    ? next.delegationLinks
    : [...next.delegationLinks, link];

  return { ...next, delegationLinks };
}

function resolveParentSourceNodeId(
  overlay: ExecutionOverlay,
  parentRunId: string,
  taskId: string,
): string | undefined {
  const parentActivities = Object.values(overlay.activitiesById)
    .filter(
      (item) =>
        item.runId === parentRunId &&
        item.nodeIds.length > 0 &&
        (item.taskId === taskId || item.status === "running"),
    )
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return parentActivities[0]?.nodeIds[0];
}

function registerRunOnOverlay(
  overlay: ExecutionOverlay,
  runId: string,
  updatedAt: string,
): ExecutionOverlay {
  if (overlay.runIds.includes(runId) && overlay.agentLabelByRunId[runId]) {
    return overlay;
  }
  const label =
    overlay.agentLabelByRunId[runId] ??
    `A${Object.keys(overlay.agentLabelByRunId).length + 1}`;
  return {
    ...overlay,
    runIds: uniqueStrings([...overlay.runIds, runId]),
    agentLabelByRunId: {
      ...overlay.agentLabelByRunId,
      [runId]: label,
    },
    updatedAt,
  };
}

function settleRunningActivities(
  overlay: ExecutionOverlay,
  timestamp: string,
  terminal: LiveNodeActivityStatus,
  onlyRunId?: string,
): ExecutionOverlay {
  const activitiesById = { ...overlay.activitiesById };
  for (const [id, activity] of Object.entries(activitiesById)) {
    if (activity.status !== "running") continue;
    if (onlyRunId && activity.runId !== onlyRunId) continue;
    activitiesById[id] = {
      ...activity,
      status: terminal,
      kind: terminal === "error" ? "failed" : activity.kind === "waiting" ? "completed" : activity.kind,
      completedAt: timestamp,
    };
  }
  return {
    ...overlay,
    activitiesById,
    updatedAt: timestamp,
  };
}

function activityId(input: {
  runId: string;
  kind: LiveNodeActivityKind;
  path?: string | undefined;
  phaseId?: string | undefined;
  label?: string;
}): string {
  const scope = input.path
    ? normalizeKey(input.path)
    : normalizeKey(input.label ?? "resource");
  const phase = input.phaseId ? `:${normalizeKey(input.phaseId)}` : "";
  return `live:${input.runId}:${input.kind}${phase}:${scope}`;
}

function normalizeKey(value: string): string {
  return value.replace(/\\/g, "/").replace(/[^a-zA-Z0-9._/-]+/g, "_");
}

function upsertPathActivity(
  overlay: ExecutionOverlay,
  input: {
    // Event payloads carry these as possibly-undefined; both are handled below.
    runId: string;
    path?: string | undefined;
    kind: LiveNodeActivityKind;
    status: LiveNodeActivityStatus;
    eventId: string;
    timestamp: string;
    fileIndex: readonly LiveGraphFileIndexEntry[];
    phaseId?: string | undefined;
    labelOverride?: string;
    preferKinds?: LiveNodeActivityKind[];
    /** When path is missing or unmapped, pin to these node ids (e.g. delegated nodeId). */
    forceNodeIds?: string[];
  },
): ExecutionOverlay {
  const resolvedFromPath = input.path
    ? resolvePathToNodeIds(input.path, input.fileIndex)
    : [];
  const nodeIds =
    resolvedFromPath.length > 0
      ? resolvedFromPath
      : (input.forceNodeIds ?? []);
  const label =
    input.labelOverride ??
    (input.path ? fileLabel(input.path) : input.kind);
  const agentId = overlay.agentLabelByRunId[input.runId] ?? undefined;

  const preferredKinds = input.preferKinds ?? [input.kind];
  let id: string | undefined;
  if (input.path) {
    for (const kind of preferredKinds) {
      const candidate = activityId({
        runId: input.runId,
        kind,
        path: input.path,
        phaseId: input.phaseId,
      });
      if (overlay.activitiesById[candidate]) {
        id = candidate;
        break;
      }
    }
  }
  id ??= activityId({
    runId: input.runId,
    kind: input.kind,
    path: input.path,
    phaseId: input.phaseId,
    label,
  });

  const existing = overlay.activitiesById[id];
  if (
    existing &&
    existing.status !== "running" &&
    input.status === "running" &&
    existing.completedAt &&
    existing.completedAt >= input.timestamp
  ) {
    // Late started must not reopen a newer completed activity.
    return {
      ...overlay,
      activitiesById: {
        ...overlay.activitiesById,
        [id]: {
          ...existing,
          sourceEventIds: uniqueStrings([
            ...existing.sourceEventIds,
            input.eventId,
          ]),
        },
      },
    };
  }

  const nextActivity: LiveNodeActivity = {
    id,
    runId: input.runId,
    ...(input.phaseId ? { taskId: input.phaseId } : {}),
    ...(agentId ? { agentId } : {}),
    kind: input.kind,
    status: input.status,
    ...(input.path ? { path: input.path } : {}),
    nodeIds,
    label,
    startedAt: existing?.startedAt ?? input.timestamp,
    ...(input.status === "running"
      ? existing?.completedAt
        ? { completedAt: existing.completedAt }
        : {}
      : { completedAt: input.timestamp }),
    sourceEventIds: uniqueStrings([
      ...(existing?.sourceEventIds ?? []),
      input.eventId,
    ]),
  };

  // Clear completedAt when (re)entering running from an older complete.
  if (input.status === "running") {
    delete (nextActivity as { completedAt?: string }).completedAt;
  }

  const activitiesById = {
    ...overlay.activitiesById,
    [id]: nextActivity,
  };

  const activityIdsByNodeId = { ...overlay.activityIdsByNodeId };
  for (const nodeId of nodeIds) {
    const prev = activityIdsByNodeId[nodeId] ?? [];
    activityIdsByNodeId[nodeId] = uniqueStrings([...prev, id]);
  }

  let unmappedActivityIds = overlay.unmappedActivityIds.filter(
    (item) => item !== id,
  );
  if (nodeIds.length === 0) {
    unmappedActivityIds = uniqueStrings([...unmappedActivityIds, id]);
  }

  return {
    ...overlay,
    activitiesById,
    activityIdsByNodeId,
    unmappedActivityIds,
  };
}

function nodeExistsInIndex(
  nodeId: string,
  fileIndex: readonly LiveGraphFileIndexEntry[],
): boolean {
  return fileIndex.some((entry) => entry.nodeIds.includes(nodeId));
}

function stripUndefinedNodes(link: LiveDelegationLink): LiveDelegationLink {
  const next: LiveDelegationLink = {
    id: link.id,
    parentRunId: link.parentRunId,
    childRunId: link.childRunId,
    sourceActivityIds: link.sourceActivityIds,
  };
  if (link.taskId) next.taskId = link.taskId;
  if (link.sourceNodeId) next.sourceNodeId = link.sourceNodeId;
  if (link.targetNodeId) next.targetNodeId = link.targetNodeId;
  return next;
}

function applyPlanCreated(
  overlay: ExecutionOverlay,
  event: Extract<AgentRunEvent, { type: "plan_created" }>,
  fileIndex: readonly LiveGraphFileIndexEntry[],
): ExecutionOverlay {
  const plan = event.payload.plan as {
    objective?: string;
    tasks?: Array<{ taskId?: string; filePath?: string; nodeId?: string }>;
  };
  let next = overlay;
  if (typeof plan.objective === "string" && plan.objective.trim()) {
    next = setAgentMetaOnOverlay(next, event.runId, {
      title: plan.objective.trim(),
    });
  }
  const tasks = Array.isArray(plan.tasks) ? plan.tasks : [];
  const plannedPaths: string[] = [];
  for (const task of tasks) {
    if (typeof task.filePath === "string" && task.filePath.trim()) {
      plannedPaths.push(task.filePath);
      next = upsertPathActivity(next, {
        runId: event.runId,
        path: task.filePath,
        kind: "planned",
        status: "complete",
        eventId: event.eventId,
        timestamp: event.timestamp,
        fileIndex,
        phaseId: task.taskId,
        ...(typeof task.nodeId === "string" &&
        resolvePathToNodeIds(task.filePath, fileIndex).length === 0
          ? { forceNodeIds: [task.nodeId] }
          : {}),
      });
    } else if (typeof task.nodeId === "string" && task.nodeId.trim()) {
      next = upsertPathActivity(next, {
        runId: event.runId,
        path: undefined,
        kind: "planned",
        status: "complete",
        eventId: event.eventId,
        timestamp: event.timestamp,
        fileIndex,
        phaseId: task.taskId,
        labelOverride: `plan:${task.nodeId}`.slice(0, 80),
        forceNodeIds: [task.nodeId],
      });
    }
  }
  return recordPlannedPaths(next, event.runId, plannedPaths);
}

function recordPlannedPaths(
  overlay: ExecutionOverlay,
  runId: string,
  paths: readonly string[],
): ExecutionOverlay {
  if (paths.length === 0) return overlay;
  const existing = overlay.plannedPathsByRunId?.[runId] ?? [];
  return {
    ...overlay,
    plannedPathsByRunId: {
      ...(overlay.plannedPathsByRunId ?? {}),
      [runId]: uniqueStrings([...existing, ...paths]),
    },
  };
}

function collectEditedNodeIdsForRunTree(
  overlay: ExecutionOverlay,
  runId: string,
): string[] {
  const relatedRuns = new Set<string>([runId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const [childId, parentId] of Object.entries(overlay.childRunParentById)) {
      if (relatedRuns.has(parentId) && !relatedRuns.has(childId)) {
        relatedRuns.add(childId);
        expanded = true;
      }
    }
  }
  const nodeIds = new Set<string>();
  for (const activity of Object.values(overlay.activitiesById)) {
    if (!relatedRuns.has(activity.runId)) continue;
    if (activity.kind === "editing" || activity.kind === "creating") {
      for (const id of activity.nodeIds) nodeIds.add(id);
    }
  }
  return [...nodeIds];
}

function isVerifyStepKind(kind: string): boolean {
  return kind === "verify" || kind === "verify_change" || kind === "verify_group";
}

function settleRunningVerificationActivities(
  overlay: ExecutionOverlay,
  runId: string,
  timestamp: string,
): ExecutionOverlay {
  let changed = false;
  const activitiesById = { ...overlay.activitiesById };
  for (const [id, activity] of Object.entries(activitiesById)) {
    if (
      activity.runId === runId &&
      activity.kind === "running_tests" &&
      activity.status === "running"
    ) {
      activitiesById[id] = {
        ...activity,
        status: "complete",
        completedAt: timestamp,
      };
      changed = true;
    }
  }
  return changed ? { ...overlay, activitiesById, updatedAt: timestamp } : overlay;
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)];
}
