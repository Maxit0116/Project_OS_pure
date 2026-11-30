import type {
  ChatSessionRecord,
  ChatSessionSnapshot,
  ImplementationPlan,
  PromptRefinement,
  RequestIntent,
  RunDecision,
} from '@contracts/index'

/**
 * Session Graph 「等你确认」 → AI Chat landing targets.
 * Reuses the same surfaces ChatPanel already renders for user gates.
 */
export type PendingConfirmKind =
  | 'decision'
  | 'intent'
  | 'refinement'
  | 'plan'
  | 'diff'

export interface PendingConfirmTarget {
  kind: PendingConfirmKind
  /** Decision / intent / refinement / plan id, or the literal `diff`. */
  id: string
  /** ISO timestamp when known — earliest pending wins. */
  createdAt?: string
}

export interface PendingConfirmInput {
  pendingIntent?: RequestIntent | null
  pendingRefinement?: PromptRefinement | null
  refinementConfirmed?: boolean
  pendingPlan?: ImplementationPlan | null
  planConfirmed?: boolean
  /** Session / run flow status used to detect diff-review gates. */
  flowStatus?: string | null
  runDecisions?: ReadonlyArray<RunDecision>
  /**
   * When true, treat diff review as a real pending confirmation
   * (Pending Changes drawer actually visible / reviewable).
   * Bare `flowStatus` / head `awaiting_review` must not invent this gate.
   */
  diffReviewPending?: boolean
}

/** Stable DOM / store key for a confirm target. */
export function pendingConfirmKey(target: PendingConfirmTarget): string {
  return `${target.kind}:${target.id}`
}

/** Parse `kind:id` keys produced by {@link pendingConfirmKey}. */
export function parsePendingConfirmKey(
  key: string | null | undefined,
): PendingConfirmTarget | null {
  const raw = key?.trim()
  if (!raw) return null
  const split = raw.indexOf(':')
  if (split <= 0) return null
  const kind = raw.slice(0, split) as PendingConfirmKind
  const id = raw.slice(split + 1).trim()
  if (!id) return null
  if (
    kind !== 'decision' &&
    kind !== 'intent' &&
    kind !== 'refinement' &&
    kind !== 'plan' &&
    kind !== 'diff'
  ) {
    return null
  }
  return { kind, id }
}

function isDraftIntent(intent: RequestIntent | null | undefined): intent is RequestIntent {
  return Boolean(intent && intent.status === 'draft')
}

function isPendingRefinement(
  refinement: PromptRefinement | null | undefined,
  confirmed: boolean | undefined,
): refinement is PromptRefinement {
  return Boolean(refinement && !confirmed)
}

function isPendingPlan(
  plan: ImplementationPlan | null | undefined,
  confirmed: boolean | undefined,
): plan is ImplementationPlan {
  return Boolean(plan && !confirmed)
}

/**
 * Ordered pending confirmations for one session (earliest first).
 * Decisions are sorted by `createdAt`; card gates follow ChatPanel order
 * (intent → refinement → plan → diff drawer).
 */
export function listPendingConfirmations(
  input: PendingConfirmInput,
): PendingConfirmTarget[] {
  const decisions = (input.runDecisions ?? [])
    .filter((item) => item.status === 'pending')
    .slice()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(
      (item): PendingConfirmTarget => ({
        kind: 'decision',
        id: item.id,
        createdAt: item.createdAt,
      }),
    )

  const cards: PendingConfirmTarget[] = []
  if (isDraftIntent(input.pendingIntent)) {
    cards.push({ kind: 'intent', id: input.pendingIntent.id })
  }
  if (isPendingRefinement(input.pendingRefinement, input.refinementConfirmed)) {
    cards.push({ kind: 'refinement', id: input.pendingRefinement.id })
  }
  if (isPendingPlan(input.pendingPlan, input.planConfirmed)) {
    cards.push({ kind: 'plan', id: input.pendingPlan.id })
  }

  // Diff is a real gate only when the Pending Changes drawer is actually
  // reviewable. Bare `flowStatus === 'awaiting_review'` / head status is a
  // stale label and must not invent a confirmation card.
  if (input.diffReviewPending === true) {
    cards.push({ kind: 'diff', id: 'diff' })
  }

  return [...decisions, ...cards]
}

export function earliestPendingConfirmation(
  input: PendingConfirmInput,
): PendingConfirmTarget | null {
  return listPendingConfirmations(input)[0] ?? null
}

export function pendingConfirmInputFromSnapshot(
  snapshot: ChatSessionSnapshot | null | undefined,
  runDecisions: ReadonlyArray<RunDecision> = [],
  options?: { diffReviewPending?: boolean },
): PendingConfirmInput {
  return {
    pendingIntent: snapshot?.pendingIntent ?? null,
    pendingRefinement: snapshot?.pendingRefinement ?? null,
    refinementConfirmed: snapshot?.refinementConfirmed,
    pendingPlan: snapshot?.pendingPlan ?? null,
    planConfirmed: snapshot?.planConfirmed,
    flowStatus: snapshot?.flowStatus ?? null,
    runDecisions,
    ...(options?.diffReviewPending !== undefined
      ? { diffReviewPending: options.diffReviewPending }
      : {}),
  }
}

export function pendingConfirmInputFromRecord(
  record: ChatSessionRecord,
  runDecisions: ReadonlyArray<RunDecision> = [],
  options?: { diffReviewPending?: boolean },
): PendingConfirmInput {
  const snap = record.snapshot
  return {
    ...pendingConfirmInputFromSnapshot(snap, runDecisions, options),
    // Head status covers stale snapshots that omitted flowStatus.
    flowStatus: snap?.flowStatus ?? record.head.status,
  }
}

/** True when the session has at least one real user gate to land on. */
export function sessionHasPendingConfirmation(
  input: PendingConfirmInput,
): boolean {
  return listPendingConfirmations(input).length > 0
}

/**
 * Session Graph 「等你确认」 visibility.
 * Active cards use live ChatPanel gate state; inactive cards must be
 * independently verified against the session record (never head status alone).
 */
export function sessionGraphShowsNeedsYou(input: {
  agentWorking: boolean
  active: boolean
  /** Live workbench: real pending confirmation in the open session. */
  liveHasPending: boolean
  /** Inactive: verified via session record + decisions, not head status. */
  inactiveVerifiedPending: boolean
}): boolean {
  if (input.agentWorking) return false
  if (input.active) return input.liveHasPending
  return input.inactiveVerifiedPending
}

/** CSS attribute selector value for ChatPanel confirm reveal. */
export function pendingConfirmSelector(target: PendingConfirmTarget): string {
  return `[data-pending-confirm="${pendingConfirmKey(target)}"]`
}

export function findPendingConfirmElement(
  root: ParentNode,
  target: PendingConfirmTarget,
): HTMLElement | null {
  const key = pendingConfirmKey(target)
  const escape =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape
      : (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return root.querySelector(`[data-pending-confirm="${escape(key)}"]`)
}
