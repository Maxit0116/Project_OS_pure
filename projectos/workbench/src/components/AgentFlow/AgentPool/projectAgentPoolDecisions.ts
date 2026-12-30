import type {
  AgentActionEvent,
  AgentDelegationEvent,
  AgentRunEvent,
} from '@contracts/index'
import type { AgentPoolTraceProjection } from './projectAgentPoolTrace'

/**
 * Agent Pool decision trace (P0 — observed only).
 *
 * A decision is something the agent chose (a direction, a design, an implementation
 * step) plus the evidence that it became real. P0 derives decisions strictly from
 * events that already exist, so every node is backed by an event id. Nothing here is
 * invented, and `provider_reasoning` / transient traces are never read: the only
 * "why" shown is a rationale field the run already persisted (e.g. edit plan rationale).
 *
 * Time (`startMs` / `endMs`) is carried as reference metadata only.
 */

/** direction = where we go / how we split; design = chosen approach; implementation = concrete step. */
export type DecisionScale = 'direction' | 'design' | 'implementation'

export type DecisionKind =
  | 'decomposition'
  | 'delegation'
  | 'scope'
  | 'approach'
  | 'implementation'
  | 'review'
  | 'policy'
  | 'recovery'

/** observed = derived from run events; declared = model-stated (P1); reviewed = independent reviewer. */
export type DecisionOrigin = 'observed' | 'declared' | 'reviewed'

export type DecisionStatus = 'realized' | 'failed' | 'pending' | 'unverified' | 'superseded'

export type DecisionKeyReason =
  | 'direction'
  | 'multiFile'
  | 'publicSurface'
  | 'destructive'
  | 'retry'
  | 'failed'
  | 'policy'
  | 'reviewRejected'
  | 'manyChildren'

export type DecisionEvidenceKind = 'diff' | 'apply' | 'verify' | 'review' | 'child'
export type DecisionEvidenceStatus = 'ok' | 'error' | 'pending' | 'skipped'

export interface DecisionEvidence {
  id: string
  kind: DecisionEvidenceKind
  status: DecisionEvidenceStatus
  eventId: string
  /** Content-derived text (path, command, criterion). Never an i18n string. */
  label: string
  paths: string[]
  operation?: 'modify' | 'create' | 'delete'
  additions?: number
  deletions?: number
  atMs: number
}

export interface DecisionAlternative {
  option: string
  rejectedBecause?: string
}

export interface DecisionOutcome {
  /** Unique files touched by diff evidence in this decision's subtree. */
  files: number
  additions: number
  deletions: number
  /** Latest apply in the subtree: true applied, false rejected/recovery, null none. */
  applied: boolean | null
  /** Latest verification in the subtree. */
  verify: 'passed' | 'failed' | 'skipped' | null
}

export interface DecisionImportance {
  key: boolean
  score: number
  reasons: DecisionKeyReason[]
}

export interface PoolDecision {
  id: string
  parentId: string | null
  scale: DecisionScale
  kind: DecisionKind
  origin: DecisionOrigin
  /**
   * Content-derived title (objective, summary, path). Empty when the decision has no
   * content title; the UI then renders a localized label for `kind` with `titleParams`.
   */
  title: string
  titleParams?: Record<string, string | number>
  why?: string
  /** Anchors / criteria the decision rests on. */
  basis: string[]
  /** Acceptance criteria stated by the plan. */
  criteria: string[]
  alternatives: DecisionAlternative[]
  /** Paths the decision touches (declared scope; realized files live in `outcome`). */
  impact: string[]
  status: DecisionStatus
  attempt?: number
  supersedesId?: string
  runId: string
  phaseId?: string
  evidence: DecisionEvidence[]
  evidenceEventIds: string[]
  childIds: string[]
  outcome: DecisionOutcome
  importance: DecisionImportance
  /** Subtree contains a key or failed decision (folder-style bubble marker). */
  subtreeHasKey: boolean
  subtreeHasFailed: boolean
  /** Reference timing, relative to the pool origin. */
  startMs: number
  endMs?: number
}

export interface AgentDecisionSummary {
  total: number
  key: number
  failed: number
  files: number
  verification: 'passed' | 'failed' | 'skipped' | 'none'
  retries: number
}

export interface AgentDecisionTree {
  /** Creation order; parents always precede children. */
  decisions: PoolDecision[]
  summary: AgentDecisionSummary
}

export interface ProjectAgentDecisionsInput {
  runId: string
  actions: ReadonlyArray<AgentActionEvent>
  delegation?: ReadonlyArray<AgentDelegationEvent>
  /** Used only to assign events with no phase id to a step / retry attempt. */
  trace?: Pick<AgentPoolTraceProjection, 'majorActions' | 'spans'> | null
  /** Pool origin (epoch ms) so reference timing lines up with the rest of the Pool. */
  originMs: number
  live: boolean
}

export const DECISION_KEY_THRESHOLD = 3
export const DECISION_KEY_MAX_RATIO = 0.25

const PUBLIC_SURFACE_PATH =
  /(^|\/)(contracts?|schemas?|migrations?|api)(\/|$)|(^|\/)(package(-lock)?|tsconfig[^/]*)\.json$|\.(sql|proto)$|(^|\/)\.env[^/]*$/iu

export function isPublicSurfacePath(path: string): boolean {
  return PUBLIC_SURFACE_PATH.test(path.replace(/\\/gu, '/'))
}

/** Every `isDecisionEvent` type is read by the projector; reasoning events are not among them. */
export function isDecisionSourceEvent(event: AgentRunEvent): boolean {
  return (
    event.type === 'edit_plan_created' ||
    event.type === 'decision_summary' ||
    event.type === 'diff_proposed' ||
    event.type === 'apply_result' ||
    event.type === 'verification_result' ||
    event.type === 'proposal_validation_result' ||
    event.type === 'batch_validation_result' ||
    event.type === 'tool_policy_decision' ||
    event.type === 'plan_created' ||
    event.type === 'task_delegated' ||
    event.type === 'child_run_completed' ||
    event.type === 'child_run_outcome' ||
    event.type === 'plan_completed' ||
    event.type === 'plan_partially_completed'
  )
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function eventMs(timestamp: string, originMs: number): number {
  const at = Date.parse(timestamp)
  return Number.isFinite(at) ? Math.max(0, at - originMs) : 0
}

function attemptFromPhase(phaseId: string | undefined): number | undefined {
  if (!phaseId) return undefined
  const match = /_r(\d+)$/u.exec(phaseId)
  return match ? Number(match[1]) + 1 : undefined
}

interface MutableDecision extends Omit<PoolDecision, 'importance' | 'subtreeHasKey' | 'subtreeHasFailed' | 'outcome' | 'childIds'> {
  /** Status forced by the source event (e.g. reviewer verdict); skips evidence derivation. */
  forcedStatus?: DecisionStatus
  /** Signals recorded at creation time, consumed by importance scoring. */
  signals: { policy?: boolean; reviewRejected?: boolean }
  order: number
  childIds: string[]
}

function emptyDecision(
  partial: Pick<MutableDecision, 'id' | 'parentId' | 'scale' | 'kind' | 'origin' | 'title' | 'runId' | 'startMs'> &
    Partial<MutableDecision>,
  order: number,
): MutableDecision {
  return {
    basis: [],
    criteria: [],
    alternatives: [],
    impact: [],
    status: 'pending',
    evidence: [],
    evidenceEventIds: [],
    signals: {},
    childIds: [],
    order,
    ...partial,
  }
}

function uniq(values: string[]): string[] {
  return [...new Set(values)]
}

/**
 * Derive the decision tree for one run lane. Returns null when the run has no
 * decision-bearing events, so callers can keep the plain timeline.
 */
export function projectAgentDecisions(
  input: ProjectAgentDecisionsInput,
): AgentDecisionTree | null {
  const { runId, originMs, live } = input
  const decisions: MutableDecision[] = []
  const byId = new Map<string, MutableDecision>()
  let order = 0

  const phaseByEvent = new Map<string, string | undefined>()
  for (const span of input.trace?.spans ?? []) {
    for (const eventId of span.evidenceEventIds) {
      if (span.actionId) phaseByEvent.set(eventId, span.actionId)
    }
  }
  const attemptByPhase = new Map<string, number>()
  for (const major of input.trace?.majorActions ?? []) {
    if (major.attempt && major.attempt > 1) attemptByPhase.set(major.actionId, major.attempt)
  }
  const phaseOf = (event: AgentActionEvent): string | undefined =>
    event.phaseId ?? phaseByEvent.get(event.eventId)
  const attemptOf = (phaseId: string | undefined): number | undefined =>
    (phaseId ? attemptByPhase.get(phaseId) : undefined) ?? attemptFromPhase(phaseId)

  const add = (decision: MutableDecision): MutableDecision => {
    decisions.push(decision)
    byId.set(decision.id, decision)
    if (decision.parentId) byId.get(decision.parentId)?.childIds.push(decision.id)
    return decision
  }
  const nextOrder = () => (order += 1)

  const planDecisionByPlanId = new Map<string, MutableDecision>()
  const delegationByTaskId = new Map<string, MutableDecision>()
  /** Latest approach-level decision: parent for implementation / review nodes. */
  let approachAnchor: MutableDecision | null = null
  /** Latest implementation-level decision: owner of diff / apply / verify evidence. */
  let evidenceAnchor: MutableDecision | null = null

  // ---- Delegation (parent run): direction → per-task design nodes ----
  for (const event of input.delegation ?? []) {
    const at = eventMs(event.timestamp, originMs)
    if (event.type === 'plan_created') {
      const plan = asRecord(event.payload.plan)
      if (!plan) continue
      const planId = asString(plan.planId) ?? event.eventId
      const tasks = Array.isArray(plan.tasks) ? plan.tasks : []
      const impact = uniq(
        tasks
          .map((task) => asRecord(task))
          .map((task) => asString(task?.filePath) ?? asString(task?.nodeId))
          .filter((value): value is string => Boolean(value)),
      )
      const decision = add(
        emptyDecision(
          {
            id: `dec:${event.eventId}`,
            parentId: null,
            scale: 'direction',
            kind: 'decomposition',
            origin: 'observed',
            title: asString(plan.objective) ?? '',
            titleParams: { count: tasks.length },
            why: asString(plan.rationale),
            impact,
            runId: event.runId || runId,
            startMs: at,
            evidenceEventIds: [event.eventId],
          },
          nextOrder(),
        ),
      )
      planDecisionByPlanId.set(planId, decision)
      continue
    }
    if (event.type === 'task_delegated') {
      const payload = asRecord(event.payload)
      if (!payload) continue
      const planId = asString(payload.planId)
      const taskId = asString(payload.taskId)
      if (!taskId) continue
      const parent = planId ? planDecisionByPlanId.get(planId) ?? null : null
      const taskDetail = findPlanTask(input.delegation ?? [], planId, taskId)
      const path = asString(payload.filePath) ?? asString(payload.nodeId) ?? taskId
      const decision = add(
        emptyDecision(
          {
            id: `dec:${event.eventId}`,
            parentId: parent?.id ?? null,
            scale: 'design',
            kind: 'delegation',
            origin: 'observed',
            title: taskDetail?.objective ?? path,
            why: taskDetail?.responsibility,
            criteria: taskDetail?.acceptanceCriteria ?? [],
            impact: [path],
            runId: event.runId || runId,
            startMs: at,
            evidenceEventIds: [event.eventId],
          },
          nextOrder(),
        ),
      )
      delegationByTaskId.set(taskId, decision)
      continue
    }
    if (event.type === 'child_run_completed') {
      const decision = delegationByTaskId.get(event.payload.taskId)
      if (!decision) continue
      const status = event.payload.status
      decision.evidence.push({
        id: `ev:${event.eventId}`,
        kind: 'child',
        status: status === 'blocked' || status === 'error' ? 'error' : 'ok',
        eventId: event.eventId,
        label: event.payload.failureCategory ?? status,
        paths: decision.impact,
        atMs: at,
      })
      decision.evidenceEventIds.push(event.eventId)
      continue
    }
    if (event.type === 'child_run_outcome') {
      const decision = delegationByTaskId.get(event.payload.taskId)
      if (!decision) continue
      decision.evidence.push({
        id: `ev:${event.eventId}`,
        kind: 'apply',
        status: event.payload.status === 'applied' ? 'ok' : 'error',
        eventId: event.eventId,
        label: event.payload.status,
        paths: decision.impact,
        atMs: at,
      })
      decision.evidenceEventIds.push(event.eventId)
      continue
    }
    if (event.type === 'plan_partially_completed') {
      const decision = planDecisionByPlanId.get(event.payload.planId)
      if (!decision) continue
      decision.evidence.push({
        id: `ev:${event.eventId}`,
        kind: 'child',
        status: 'error',
        eventId: event.eventId,
        label: event.payload.reason,
        paths: [],
        atMs: at,
      })
      decision.evidenceEventIds.push(event.eventId)
      continue
    }
    if (event.type === 'plan_completed') {
      const decision = planDecisionByPlanId.get(event.payload.planId)
      if (!decision) continue
      decision.evidence.push({
        id: `ev:${event.eventId}`,
        kind: 'child',
        status: 'ok',
        eventId: event.eventId,
        label: 'plan_completed',
        paths: [],
        atMs: at,
      })
      decision.evidenceEventIds.push(event.eventId)
    }
  }

  // ---- Action events (this run): design → implementation → evidence ----
  for (const event of input.actions) {
    const at = eventMs(event.timestamp, originMs)
    const phaseId = phaseOf(event)
    const attempt = attemptOf(phaseId)
    switch (event.type) {
      case 'edit_plan_created': {
        const p = event.payload
        const noChange = p.changeRequired === false
        // A second edit plan for the same file means the first one did not hold: it is superseded.
        const previous = noChange
          ? null
          : ([...decisions]
              .reverse()
              .find(
                (item) =>
                  (item.kind === 'approach' || item.kind === 'recovery') &&
                  item.impact.includes(p.path) &&
                  item.forcedStatus !== 'superseded',
              ) ?? null)
        const isRetry = Boolean(previous) || (attempt != null && attempt > 1)
        const decision = add(
          emptyDecision(
            {
              id: `dec:${event.eventId}`,
              parentId: previous?.parentId ?? null,
              scale: noChange ? 'direction' : 'design',
              kind: noChange ? 'scope' : isRetry ? 'recovery' : 'approach',
              origin: 'observed',
              title: p.objective,
              why: p.rationale,
              basis: p.anchors,
              criteria: p.acceptanceCriteria,
              impact: [p.path],
              attempt: isRetry ? Math.max(attempt ?? 1, 2) : attempt,
              supersedesId: previous?.id,
              runId: event.runId || runId,
              phaseId,
              startMs: at,
              evidenceEventIds: [event.eventId],
              forcedStatus: noChange ? 'realized' : undefined,
            },
            nextOrder(),
          ),
        )
        if (previous) previous.status = 'superseded'
        if (previous) previous.forcedStatus = 'superseded'
        if (!noChange) {
          approachAnchor = decision
          evidenceAnchor = null
        }
        break
      }
      case 'decision_summary': {
        const decision = add(
          emptyDecision(
            {
              id: `dec:${event.eventId}`,
              parentId: approachAnchor?.id ?? null,
              scale: 'implementation',
              kind: 'implementation',
              origin: 'observed',
              title: event.payload.summary,
              attempt,
              runId: event.runId || runId,
              phaseId,
              startMs: at,
              evidenceEventIds: [event.eventId],
            },
            nextOrder(),
          ),
        )
        // A re-generated summary under the same approach replaces the earlier one.
        if (attempt != null && attempt > 1 && approachAnchor) {
          const earlier = approachAnchor.childIds
            .map((id) => byId.get(id))
            .find(
              (item): item is MutableDecision =>
                Boolean(item) &&
                item!.id !== decision.id &&
                item!.kind === 'implementation' &&
                item!.status !== 'superseded',
            )
          if (earlier) {
            earlier.status = 'superseded'
            earlier.forcedStatus = 'superseded'
            decision.supersedesId = earlier.id
          }
        }
        evidenceAnchor = decision
        break
      }
      case 'diff_proposed': {
        const owner = ensureEvidenceAnchor()
        owner.evidenceEventIds.push(event.eventId)
        for (const file of event.payload.files ?? []) {
          owner.evidence.push({
            id: `ev:${event.eventId}:${file.path}`,
            kind: 'diff',
            status: 'pending',
            eventId: event.eventId,
            label: file.path,
            paths: [file.path],
            operation: file.operation,
            additions: file.additions,
            deletions: file.deletions,
            atMs: at,
          })
          owner.impact = uniq([...owner.impact, file.path])
        }
        break
      }
      case 'apply_result': {
        const owner = evidenceAnchor ?? approachAnchor
        if (!owner) break
        owner.evidenceEventIds.push(event.eventId)
        const ok = event.payload.outcome === 'applied'
        owner.evidence.push({
          id: `ev:${event.eventId}`,
          kind: 'apply',
          status: ok ? 'ok' : 'error',
          eventId: event.eventId,
          label: event.payload.filesWritten.join(', ') || event.payload.outcome,
          paths: event.payload.filesWritten,
          atMs: at,
        })
        break
      }
      case 'verification_result': {
        const owner = evidenceAnchor ?? approachAnchor
        if (!owner) break
        owner.evidenceEventIds.push(event.eventId)
        const status: DecisionEvidenceStatus =
          event.payload.status === 'passed'
            ? 'ok'
            : event.payload.status === 'failed'
              ? 'error'
              : 'skipped'
        owner.evidence.push({
          id: `ev:${event.eventId}`,
          kind: 'verify',
          status,
          eventId: event.eventId,
          label: event.payload.command ?? event.payload.summary ?? event.payload.status,
          paths: [],
          atMs: at,
        })
        break
      }
      case 'proposal_validation_result': {
        const p = event.payload
        const rejected = p.verdict === 'invalid' || p.scopeStatus === 'violation'
        const decision = add(
          emptyDecision(
            {
              id: `dec:${event.eventId}`,
              parentId: approachAnchor?.id ?? null,
              scale: 'implementation',
              kind: 'review',
              origin: 'reviewed',
              title: p.summary,
              why: p.rationale,
              basis: p.criteria.map((item) => item.criterion),
              impact: [p.path],
              attempt,
              runId: event.runId || runId,
              phaseId,
              startMs: at,
              evidenceEventIds: [event.eventId],
              forcedStatus: rejected ? 'failed' : 'realized',
              evidence: p.criteria.map((item, index) => ({
                id: `ev:${event.eventId}:c${index}`,
                kind: 'review' as const,
                status:
                  item.status === 'satisfied'
                    ? ('ok' as const)
                    : item.status === 'unsatisfied'
                      ? ('error' as const)
                      : ('pending' as const),
                eventId: event.eventId,
                label: item.criterion,
                paths: [],
                atMs: at,
              })),
            },
            nextOrder(),
          ),
        )
        decision.signals.reviewRejected = rejected
        break
      }
      case 'batch_validation_result': {
        const p = event.payload
        const parent = planDecisionByPlanId.get(p.planId) ?? null
        const rejected = p.verdict === 'invalid'
        const decision = add(
          emptyDecision(
            {
              id: `dec:${event.eventId}`,
              parentId: parent?.id ?? null,
              scale: 'design',
              kind: 'review',
              origin: 'reviewed',
              title: p.summary,
              why: p.rationale,
              impact: uniq(p.tasks.map((task) => task.path)),
              runId: event.runId || runId,
              phaseId,
              startMs: at,
              evidenceEventIds: [event.eventId],
              forcedStatus: rejected ? 'failed' : 'realized',
              evidence: p.tasks.map((task) => ({
                id: `ev:${event.eventId}:${task.taskId}`,
                kind: 'review' as const,
                status:
                  task.status === 'consistent'
                    ? ('ok' as const)
                    : task.status === 'inconsistent'
                      ? ('error' as const)
                      : ('pending' as const),
                eventId: event.eventId,
                label: task.path,
                paths: [task.path],
                atMs: at,
              })),
            },
            nextOrder(),
          ),
        )
        decision.signals.reviewRejected = rejected
        break
      }
      case 'tool_policy_decision': {
        const p = event.payload
        if (p.decision === 'allow') break
        const denied = p.decision === 'deny'
        const decision = add(
          emptyDecision(
            {
              id: `dec:${event.eventId}`,
              parentId: (evidenceAnchor ?? approachAnchor)?.id ?? null,
              scale: 'implementation',
              kind: 'policy',
              origin: 'observed',
              title: p.tool,
              titleParams: { decision: p.decision },
              why: p.reason,
              attempt,
              runId: event.runId || runId,
              phaseId,
              startMs: at,
              evidenceEventIds: [event.eventId],
              forcedStatus: denied ? 'failed' : undefined,
            },
            nextOrder(),
          ),
        )
        decision.signals.policy = true
        break
      }
      default:
        break
    }
  }

  function ensureEvidenceAnchor(): MutableDecision {
    if (evidenceAnchor) return evidenceAnchor
    const decision = add(
      emptyDecision(
        {
          id: `dec:implicit:${decisions.length}`,
          parentId: approachAnchor?.id ?? null,
          scale: 'implementation',
          kind: 'implementation',
          origin: 'observed',
          title: '',
          runId,
          startMs: input.actions[0] ? eventMs(input.actions[0].timestamp, originMs) : 0,
        },
        nextOrder(),
      ),
    )
    evidenceAnchor = decision
    return decision
  }

  if (decisions.length === 0) return null
  return finalizeDecisionTree(decisions, live)
}

interface PlanTaskDetail {
  objective?: string
  responsibility?: string
  acceptanceCriteria?: string[]
}

function findPlanTask(
  events: ReadonlyArray<AgentDelegationEvent>,
  planId: string | undefined,
  taskId: string,
): PlanTaskDetail | null {
  for (const event of events) {
    if (event.type !== 'plan_created') continue
    const plan = asRecord(event.payload.plan)
    if (!plan) continue
    if (planId && asString(plan.planId) && asString(plan.planId) !== planId) continue
    const tasks = Array.isArray(plan.tasks) ? plan.tasks : []
    for (const task of tasks) {
      const record = asRecord(task)
      if (!record || asString(record.taskId) !== taskId) continue
      const criteria = Array.isArray(record.acceptanceCriteria)
        ? record.acceptanceCriteria.filter((item): item is string => typeof item === 'string')
        : undefined
      return {
        objective: asString(record.objective),
        responsibility: asString(record.responsibility),
        acceptanceCriteria: criteria,
      }
    }
  }
  return null
}

function ownStatus(decision: MutableDecision, live: boolean): DecisionStatus {
  if (decision.forcedStatus) return decision.forcedStatus
  const evidence = decision.evidence.filter((item) => item.kind !== 'review')
  if (evidence.some((item) => item.status === 'error')) return 'failed'
  const applied = evidence.some((item) => item.kind === 'apply' && item.status === 'ok')
  const verifies = evidence.filter((item) => item.kind === 'verify')
  const childOk = evidence.some((item) => item.kind === 'child' && item.status === 'ok')
  if (applied) {
    return verifies.length > 0 && verifies.every((item) => item.status === 'skipped')
      ? 'unverified'
      : 'realized'
  }
  if (childOk) return 'realized'
  return live ? 'pending' : 'unverified'
}

function finalizeDecisionTree(
  decisions: MutableDecision[],
  live: boolean,
): AgentDecisionTree {
  const byId = new Map(decisions.map((decision) => [decision.id, decision]))

  // Bottom-up pass (children are always created after parents, so walk in reverse).
  const outcomes = new Map<string, DecisionOutcome>()
  const statuses = new Map<string, DecisionStatus>()
  const ends = new Map<string, number>()
  const subtreeKey = new Map<string, boolean>()
  const subtreeFailed = new Map<string, boolean>()
  const subtreeFiles = new Map<string, Map<string, { additions: number; deletions: number; op?: string }>>()
  const subtreeDestructive = new Map<string, boolean>()
  const subtreeSurface = new Map<string, boolean>()

  const reversed = [...decisions].reverse()
  for (const decision of reversed) {
    const children = decision.childIds
      .map((id) => byId.get(id))
      .filter((item): item is MutableDecision => Boolean(item))
    const activeChildren = children.filter((child) => statuses.get(child.id) !== 'superseded')

    let status = ownStatus(decision, live)
    const childStatuses = activeChildren.map((child) => statuses.get(child.id)!)
    if (status !== 'superseded' && decision.forcedStatus !== 'failed' && childStatuses.length > 0) {
      const hasOwnEvidence = decision.evidence.some((item) => item.kind !== 'review')
      if (childStatuses.includes('failed')) {
        status = 'failed'
      } else if (!hasOwnEvidence) {
        // Pure container: its status is what its children say.
        status = childStatuses.includes('pending')
          ? 'pending'
          : childStatuses.includes('unverified')
            ? 'unverified'
            : (decision.forcedStatus ?? 'realized')
      } else if (status === 'realized') {
        if (childStatuses.includes('pending')) status = 'pending'
        else if (childStatuses.includes('unverified')) status = 'unverified'
      }
    }
    statuses.set(decision.id, status)

    const files = new Map<string, { additions: number; deletions: number; op?: string }>()
    let destructive = false
    let surface = false
    let lastApply: boolean | null = null
    let lastVerify: DecisionOutcome['verify'] = null
    let lastEvidenceAt = decision.startMs
    for (const item of decision.evidence) {
      lastEvidenceAt = Math.max(lastEvidenceAt, item.atMs)
      if (item.kind === 'diff') {
        for (const path of item.paths) {
          files.set(path, {
            additions: item.additions ?? 0,
            deletions: item.deletions ?? 0,
            op: item.operation,
          })
          if (item.operation === 'delete') destructive = true
          if (isPublicSurfacePath(path)) surface = true
        }
      }
      if (item.kind === 'apply') lastApply = item.status === 'ok'
      if (item.kind === 'verify') {
        lastVerify =
          item.status === 'ok' ? 'passed' : item.status === 'error' ? 'failed' : 'skipped'
      }
    }
    for (const path of decision.impact) {
      if (isPublicSurfacePath(path)) surface = true
    }
    let hasFailed = status === 'failed'
    let childEnd = lastEvidenceAt
    for (const child of activeChildren) {
      const childFiles = subtreeFiles.get(child.id)
      if (childFiles) for (const [path, value] of childFiles) files.set(path, value)
      if (subtreeDestructive.get(child.id)) destructive = true
      if (subtreeSurface.get(child.id)) surface = true
      const childOutcome = outcomes.get(child.id)
      if (childOutcome) {
        if (childOutcome.applied != null) lastApply = childOutcome.applied
        if (childOutcome.verify != null) lastVerify = childOutcome.verify
      }
      if (subtreeFailed.get(child.id)) hasFailed = true
      childEnd = Math.max(childEnd, ends.get(child.id) ?? 0)
    }
    ends.set(decision.id, childEnd)
    subtreeFiles.set(decision.id, files)
    subtreeDestructive.set(decision.id, destructive)
    subtreeSurface.set(decision.id, surface)
    subtreeFailed.set(decision.id, hasFailed)
    let additions = 0
    let deletions = 0
    for (const value of files.values()) {
      additions += value.additions
      deletions += value.deletions
    }
    outcomes.set(decision.id, {
      files: files.size,
      additions,
      deletions,
      applied: lastApply,
      verify: lastVerify,
    })
  }

  // Importance: system-scored from evidence signals (P0 has no declared hints).
  const scored = decisions.map((decision) => {
    const reasons: DecisionKeyReason[] = []
    let score = 0
    const bump = (reason: DecisionKeyReason, weight: number) => {
      reasons.push(reason)
      score += weight
    }
    const status = statuses.get(decision.id)!
    const files = outcomes.get(decision.id)?.files ?? 0
    if (decision.scale === 'direction') bump('direction', 1)
    if (files >= 3) bump('multiFile', 2)
    else if (files === 2) bump('multiFile', 1)
    if (subtreeSurface.get(decision.id)) bump('publicSurface', 2)
    if (subtreeDestructive.get(decision.id)) bump('destructive', 3)
    // The recovery approach is the "retry" decision; its implementation children merely ran in that attempt.
    if (decision.kind === 'recovery' || (decision.supersedesId && decision.scale !== 'implementation')) {
      bump('retry', 3)
    }
    if (status === 'failed') bump('failed', 2)
    if (decision.signals.policy) bump('policy', 2)
    if (decision.signals.reviewRejected) bump('reviewRejected', 2)
    if (decision.childIds.length >= 3) bump('manyChildren', 1)
    return { decision, score, reasons }
  })

  const maxKeys = Math.max(1, Math.ceil(decisions.length * DECISION_KEY_MAX_RATIO))
  const keyIds = new Set(
    scored
      .filter((item) => item.score >= DECISION_KEY_THRESHOLD && statuses.get(item.decision.id) !== 'superseded')
      .sort((a, b) => b.score - a.score || a.decision.order - b.decision.order)
      .slice(0, maxKeys)
      .map((item) => item.decision.id),
  )

  for (const decision of reversed) {
    const children = decision.childIds.map((id) => byId.get(id)).filter(Boolean) as MutableDecision[]
    subtreeKey.set(
      decision.id,
      keyIds.has(decision.id) || children.some((child) => subtreeKey.get(child.id)),
    )
  }

  const result: PoolDecision[] = scored.map(({ decision, score, reasons }) => {
    // Internal bookkeeping fields never leave the projector.
    const { forcedStatus, signals, order, ...rest } = decision
    void [forcedStatus, signals, order]
    return {
      ...rest,
      status: statuses.get(decision.id)!,
      importance: { key: keyIds.has(decision.id), score, reasons },
      outcome: outcomes.get(decision.id)!,
      subtreeHasKey: Boolean(subtreeKey.get(decision.id)),
      subtreeHasFailed: Boolean(subtreeFailed.get(decision.id)),
      endMs: ends.get(decision.id),
    }
  })

  return { decisions: result, summary: summarizeDecisions(result) }
}

function summarizeDecisions(decisions: PoolDecision[]): AgentDecisionSummary {
  const files = new Set<string>()
  let verification: AgentDecisionSummary['verification'] = 'none'
  let lastVerifyAt = -1
  let retries = 0
  for (const decision of decisions) {
    for (const item of decision.evidence) {
      if (item.kind === 'diff') for (const path of item.paths) files.add(path)
      if (item.kind === 'verify' && item.atMs >= lastVerifyAt) {
        lastVerifyAt = item.atMs
        verification =
          item.status === 'ok' ? 'passed' : item.status === 'error' ? 'failed' : 'skipped'
      }
    }
    if (decision.supersedesId) retries += 1
  }
  return {
    total: decisions.length,
    key: decisions.filter((decision) => decision.importance.key).length,
    failed: decisions.filter((decision) => decision.status === 'failed').length,
    files: files.size,
    verification,
    retries,
  }
}

// ---------------------------------------------------------------------------
// View helpers
// ---------------------------------------------------------------------------

export interface DecisionTreeRow {
  /** Decision row, or one of its evidence leaves. */
  type: 'decision' | 'evidence'
  id: string
  depth: number
  decision: PoolDecision
  evidence?: DecisionEvidence
  hasChildren: boolean
  expanded: boolean
}

/** Folder-style default: Direction and Design open, Implementation closed. */
export function isDefaultExpanded(decision: PoolDecision): boolean {
  return decision.scale !== 'implementation'
}

/** Evidence shown as tree leaves (criterion-level review rows live in the detail panel). */
export function leafEvidence(decision: PoolDecision): DecisionEvidence[] {
  return decision.evidence.filter((item) => item.kind !== 'review')
}

export function flattenDecisionRows(
  tree: AgentDecisionTree,
  options: { toggled?: ReadonlySet<string>; keyOnly?: boolean } = {},
): DecisionTreeRow[] {
  const toggled = options.toggled ?? new Set<string>()
  const keyOnly = options.keyOnly ?? false
  const byId = new Map(tree.decisions.map((decision) => [decision.id, decision]))
  const rows: DecisionTreeRow[] = []

  const visibleInKeyOnly = (decision: PoolDecision) => decision.subtreeHasKey

  const walk = (decision: PoolDecision, depth: number) => {
    if (keyOnly && !visibleInKeyOnly(decision)) return
    const leaves = keyOnly ? [] : leafEvidence(decision)
    const children = decision.childIds
      .map((id) => byId.get(id))
      .filter((child): child is PoolDecision => Boolean(child))
      .filter((child) => !keyOnly || visibleInKeyOnly(child))
    const hasChildren = children.length > 0 || leaves.length > 0
    // Key-only forces the path to key decisions open; otherwise default XOR user toggle.
    const expanded = keyOnly
      ? children.length > 0
      : isDefaultExpanded(decision) !== toggled.has(decision.id)
    rows.push({ type: 'decision', id: decision.id, depth, decision, hasChildren, expanded })
    if (!expanded) return
    for (const leaf of leaves) {
      rows.push({
        type: 'evidence',
        id: leaf.id,
        depth: depth + 1,
        decision,
        evidence: leaf,
        hasChildren: false,
        expanded: false,
      })
    }
    for (const child of children) walk(child, depth + 1)
  }

  for (const decision of tree.decisions) {
    if (decision.parentId == null || !byId.has(decision.parentId)) walk(decision, 0)
  }
  return rows
}
