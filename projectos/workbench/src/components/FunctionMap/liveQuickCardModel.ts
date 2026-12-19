import type {
  ExecutionOverlay,
  LiveNodeActivity,
  LiveNodeActivityKind,
  LiveNodeActivityStatus,
  LiveNodeConflictKind,
  LiveNodeSummary,
} from '@contracts/index'
import { listChangeEntriesFromActivities } from '../../../../services/live-graph/index.js'

export const MAX_VISIBLE_FILES = 3
export const MAX_VISIBLE_AGENTS = 3

export interface QuickCardAgentEntry {
  runId: string
  label: string
  role?: string
  title?: string
  sessionId?: string
  kind: LiveNodeActivityKind
  status: LiveNodeActivityStatus
  isRunning: boolean
  startedAt?: string
  completedAt?: string
  path?: string
}

export interface QuickCardFileRow {
  path: string
  displayPath: string
  status: 'running' | 'complete' | 'error'
  kind: LiveNodeActivityKind
}

export interface QuickCardIntent {
  text: string
  role?: string
  isCode?: boolean
}

export type QuickCardBlocker =
  | {
      tone: 'error'
      kind: 'conflict'
      conflictKind: LiveNodeConflictKind
      agents: string[]
      file?: string
    }
  | {
      tone: 'approval'
      kind: 'approval'
      detail?: string
    }
  | {
      tone: 'error'
      kind: 'failed'
      detail?: string
    }

export type QuickCardTimeToken =
  | { kind: 'duration'; text: string }
  | { kind: 'ago'; key: 'justNow' | 'secondsAgo' | 'minutesAgo' | 'hoursAgo'; count?: number }

export function fileBaseName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
}

/**
 * Compute the shortest distinct trailing path label for each input path
 * so colliding basenames (e.g. `a/index.ts` and `b/index.ts`) remain legible.
 */
export function disambiguateFilePaths(paths: readonly string[]): Map<string, string> {
  const normalized = paths.map((raw) => ({
    raw,
    parts: raw.replace(/\\/g, '/').split('/').filter(Boolean),
  }))
  const depthByPath = new Map<string, number>()
  for (const item of normalized) {
    depthByPath.set(item.raw, 1)
  }

  let changed = true
  let guard = 0
  while (changed && guard < 16) {
    changed = false
    guard += 1
    const buckets = new Map<string, typeof normalized>()
    for (const item of normalized) {
      const depth = depthByPath.get(item.raw) ?? 1
      const label =
        item.parts.length === 0 ? item.raw : item.parts.slice(-depth).join('/')
      const group = buckets.get(label)
      if (group) group.push(item)
      else buckets.set(label, [item])
    }
    for (const group of buckets.values()) {
      if (group.length <= 1) continue
      for (const item of group) {
        const depth = depthByPath.get(item.raw) ?? 1
        if (depth < item.parts.length) {
          depthByPath.set(item.raw, depth + 1)
          changed = true
        }
      }
    }
  }

  const result = new Map<string, string>()
  for (const item of normalized) {
    const depth = depthByPath.get(item.raw) ?? 1
    result.set(
      item.raw,
      item.parts.length === 0 ? item.raw : item.parts.slice(-depth).join('/'),
    )
  }
  return result
}

export function formatQuickCardTime(
  timestampIso: string | undefined,
  nowMs: number,
  isRunning: boolean,
): QuickCardTimeToken | null {
  if (!timestampIso) return null
  const tsMs = Date.parse(timestampIso)
  if (!Number.isFinite(tsMs)) return null
  const deltaSec = Math.max(0, Math.floor((nowMs - tsMs) / 1000))

  if (isRunning) {
    if (deltaSec < 60) return { kind: 'duration', text: `${deltaSec}s` }
    const mins = Math.floor(deltaSec / 60)
    if (mins < 60) return { kind: 'duration', text: `${mins}m` }
    const hours = Math.floor(mins / 60)
    const remMins = mins % 60
    return { kind: 'duration', text: remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h` }
  }

  if (deltaSec < 10) return { kind: 'ago', key: 'justNow' }
  if (deltaSec < 60) return { kind: 'ago', key: 'secondsAgo', count: deltaSec }
  const mins = Math.floor(deltaSec / 60)
  if (mins < 60) return { kind: 'ago', key: 'minutesAgo', count: mins }
  const hours = Math.floor(mins / 60)
  return { kind: 'ago', key: 'hoursAgo', count: hours }
}

function resolveSessionIdForRun(
  overlay: ExecutionOverlay | null | undefined,
  runId: string,
): string | undefined {
  if (!overlay?.agentMetaByRunId) return undefined
  let cursor: string | undefined = runId
  const visited = new Set<string>()
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor)
    const meta = overlay.agentMetaByRunId[cursor]
    if (meta?.sessionId) return meta.sessionId
    cursor = overlay.childRunParentById[cursor]
  }
  return undefined
}

function activityRank(activity: LiveNodeActivity): number {
  if (activity.status === 'running') {
    if (activity.kind === 'needs_approval') return 4
    if (activity.kind === 'waiting') return 3
    if (activity.kind === 'editing' || activity.kind === 'creating') return 2
    return 1
  }
  if (activity.status === 'error') return 0
  return -1
}

function compareActivities(a: LiveNodeActivity, b: LiveNodeActivity): number {
  const rankDiff = activityRank(b) - activityRank(a)
  if (rankDiff !== 0) return rankDiff
  const aTime = a.completedAt ?? a.startedAt
  const bTime = b.completedAt ?? b.startedAt
  return bTime.localeCompare(aTime)
}

export function buildAgentEntries(
  activities: readonly LiveNodeActivity[],
  overlay: ExecutionOverlay | null | undefined,
  summary: LiveNodeSummary,
): QuickCardAgentEntry[] {
  const byRunId = new Map<string, LiveNodeActivity[]>()
  for (const act of activities) {
    const bucket = byRunId.get(act.runId)
    if (bucket) bucket.push(act)
    else byRunId.set(act.runId, [act])
  }

  const entries: QuickCardAgentEntry[] = []
  for (const [runId, runActivities] of byRunId.entries()) {
    const sorted = [...runActivities].sort(compareActivities)
    const primary = sorted[0]!
    const meta = overlay?.agentMetaByRunId?.[runId]
    const label =
      meta?.label ??
      overlay?.agentLabelByRunId[runId] ??
      primary.agentId ??
      runId.slice(0, 6)
    const earliestRunningStart = runActivities
      .filter((a) => a.status === 'running')
      .map((a) => a.startedAt)
      .sort()[0]
    entries.push({
      runId,
      label,
      role: meta?.role,
      title: meta?.title,
      sessionId: resolveSessionIdForRun(overlay, runId),
      kind: primary.kind,
      status: primary.status,
      isRunning: primary.status === 'running',
      startedAt: earliestRunningStart ?? primary.startedAt,
      completedAt: primary.completedAt,
      path: primary.path,
    })
  }

  if (entries.length === 0 && (summary.agentLabels?.length ?? 0) > 0) {
    const fallbackRunId = overlay?.runId ?? ''
    for (const label of summary.agentLabels) {
      entries.push({
        runId: fallbackRunId,
        label,
        sessionId: fallbackRunId ? resolveSessionIdForRun(overlay, fallbackRunId) : undefined,
        kind: summary.primaryKind,
        status: summary.primaryStatus,
        isRunning: summary.primaryStatus === 'running',
      })
    }
  }

  return entries.sort((a, b) => {
    const aActive = a.isRunning ? 1 : 0
    const bActive = b.isRunning ? 1 : 0
    if (aActive !== bActive) return bActive - aActive
    const aTime = a.completedAt ?? a.startedAt ?? ''
    const bTime = b.completedAt ?? b.startedAt ?? ''
    return bTime.localeCompare(aTime)
  })
}

export function partitionQuickFiles(
  activities: readonly LiveNodeActivity[],
  summary: LiveNodeSummary,
): {
  editRows: QuickCardFileRow[]
  totalEditCount: number
  hiddenEditCount: number
  readOnlyCount: number
} {
  const changes = listChangeEntriesFromActivities(activities)
  const visible = changes.slice(0, MAX_VISIBLE_FILES)
  const displayMap = disambiguateFilePaths(visible.map((c) => c.path))
  const editRows: QuickCardFileRow[] = visible.map((entry) => ({
    path: entry.path,
    displayPath: displayMap.get(entry.path) ?? fileBaseName(entry.path),
    status: entry.status,
    kind: entry.kind,
  }))

  const totalEditCount = Math.max(changes.length, summary.totalEditCount ?? 0)
  const hiddenEditCount = Math.max(0, totalEditCount - editRows.length)

  if (changes.length > 0) {
    return { editRows, totalEditCount, hiddenEditCount, readOnlyCount: 0 }
  }

  const seenPaths = new Set<string>()
  for (const act of activities) {
    if (act.path) seenPaths.add(act.path)
  }
  const readOnlyCount = Math.max(seenPaths.size, summary.rolledUpFileCount ?? 0)
  return { editRows: [], totalEditCount, hiddenEditCount, readOnlyCount }
}

function isRedundantFileLabel(
  label: string,
  editRows: readonly QuickCardFileRow[],
  activities: readonly LiveNodeActivity[],
): boolean {
  const normalized = label.trim().replace(/\\/g, '/').toLowerCase()
  if (!normalized) return true
  for (const row of editRows) {
    if (
      row.path.replace(/\\/g, '/').toLowerCase() === normalized ||
      fileBaseName(row.path).toLowerCase() === normalized ||
      row.displayPath.toLowerCase() === normalized
    ) {
      return true
    }
  }
  for (const act of activities) {
    if (!act.path) continue
    if (
      act.path.replace(/\\/g, '/').toLowerCase() === normalized ||
      fileBaseName(act.path).toLowerCase() === normalized
    ) {
      return true
    }
  }
  return false
}

export function selectFocusIntent(input: {
  summary: LiveNodeSummary
  primaryAgent?: QuickCardAgentEntry
  editRows: readonly QuickCardFileRow[]
  activities: readonly LiveNodeActivity[]
  kindLabel: string
}): QuickCardIntent | null {
  const { summary, primaryAgent, editRows, activities, kindLabel } = input
  const rawLabel = summary.label?.trim()

  if (summary.primaryKind === 'waiting' && rawLabel) {
    return { text: rawLabel, role: primaryAgent?.role }
  }

  if (summary.primaryKind === 'running_tests' && rawLabel) {
    return { text: rawLabel, isCode: true, role: primaryAgent?.role }
  }

  const agentTitle = primaryAgent?.title?.trim()
  if (agentTitle) {
    return { text: agentTitle, role: primaryAgent?.role }
  }

  if (
    rawLabel &&
    rawLabel.toLowerCase() !== kindLabel.trim().toLowerCase() &&
    !isRedundantFileLabel(rawLabel, editRows, activities)
  ) {
    return { text: rawLabel, role: primaryAgent?.role }
  }

  return null
}

export function buildBlockerDetail(input: {
  summary: LiveNodeSummary
  activities: readonly LiveNodeActivity[]
  overlay: ExecutionOverlay | null | undefined
  verificationReasonText?: string
}): QuickCardBlocker | null {
  const { summary, activities, overlay, verificationReasonText } = input

  if (summary.hasConflict) {
    const running = activities.filter(
      (a) =>
        a.status === 'running' &&
        (a.kind === 'editing' || a.kind === 'creating' || a.kind === 'reading'),
    )
    const agents = [
      ...new Set(
        running.map(
          (a) =>
            overlay?.agentMetaByRunId?.[a.runId]?.label ??
            overlay?.agentLabelByRunId[a.runId] ??
            a.agentId ??
            a.runId.slice(0, 6),
        ),
      ),
    ]
    const effectiveAgents = agents.length > 0 ? agents : (summary.agentLabels ?? [])

    const runsByPath = new Map<string, Set<string>>()
    for (const act of running) {
      if (!act.path) continue
      const set = runsByPath.get(act.path) ?? new Set<string>()
      set.add(act.runId)
      runsByPath.set(act.path, set)
    }
    let sharedPath: string | undefined
    for (const [path, runSet] of runsByPath.entries()) {
      if (runSet.size >= 2) {
        sharedPath = path
        break
      }
    }
    const candidatePath = sharedPath ?? running.find((a) => a.path)?.path
    return {
      tone: 'error',
      kind: 'conflict',
      conflictKind: summary.conflictKind ?? 'write_write',
      agents: effectiveAgents,
      file: candidatePath ? fileBaseName(candidatePath) : undefined,
    }
  }

  if (summary.primaryKind === 'needs_approval') {
    const approvalAct = activities
      .filter((a) => a.kind === 'needs_approval')
      .sort(compareActivities)[0]
    const detail =
      approvalAct?.label?.trim() ||
      overlay?.verificationNarrative?.command?.trim() ||
      overlay?.verificationNarrative?.summary?.trim() ||
      undefined
    return { tone: 'approval', kind: 'approval', detail }
  }

  if (summary.primaryKind === 'failed' || summary.verificationStatus === 'failed') {
    const narrative = overlay?.verificationNarrative
    const failedAct = activities
      .filter((a) => a.status === 'error' || a.kind === 'failed')
      .sort(compareActivities)[0]
    const detail =
      narrative?.summary?.trim() ||
      narrative?.command?.trim() ||
      (narrative?.reason ? verificationReasonText : undefined) ||
      failedAct?.label?.trim() ||
      undefined
    return { tone: 'error', kind: 'failed', detail }
  }

  return null
}

export function resolveCardTimestamp(
  activities: readonly LiveNodeActivity[],
  isRunning: boolean,
): string | undefined {
  if (activities.length === 0) return undefined
  if (isRunning) {
    return activities
      .filter((a) => a.status === 'running')
      .map((a) => a.startedAt)
      .sort()[0]
  }
  return activities
    .map((a) => a.completedAt ?? a.startedAt)
    .sort()
    .at(-1)
}
