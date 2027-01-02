/**
 * Detect GitHub Graph blockers and drive dirty-tree repair with
 * propose → confirm → execute semantics (never mutate before confirm).
 *
 * Prefer structured `kind` / `code` from callers and git APIs. Message
 * heuristics are a fallback for English server strings only — never feed
 * localized UI copy into classification as the sole signal.
 */

export type GithubGraphRecoveryKind =
  | 'working-tree-dirty'
  | 'merge-conflict'
  | 'generic-git'

/** Mirrors `WorkspaceGitMutationCode` without importing contracts into UI heuristics. */
export type GithubGraphMutationCode = 'WORKING_TREE_DIRTY' | 'MERGE_CONFLICT'

export type PendingGithubGraphAction =
  | { type: 'none' }
  | { type: 'checkout'; branch: string; nodeId: string }
  | { type: 'push'; branch: string }
  | { type: 'pull'; branch: string }
  | { type: 'rollback'; branch: string }
  | { type: 'revert'; sha: string }

/** Recoverable dirty-tree actions supported by product semantics. */
export type DirtyTreeRepairAction = 'stash' | 'commit'

export type DirtyTreeRepairPlan = {
  action: DirtyTreeRepairAction
  /** Short label for the option. */
  title: string
  /** One-line explanation of what will happen. */
  summary: string
  /** Default message used when executing stash/commit. */
  message: string
  /** Prefer this option when presenting choices. */
  recommended: boolean
}

export type DirtyTreeRepairPhase =
  | 'idle'
  | 'awaiting-confirm'
  | 'executing'
  | 'failed'
  | 'cancelled'
  | 'done'

export type DirtyTreeRepairSession = {
  phase: DirtyTreeRepairPhase
  kind: GithubGraphRecoveryKind
  blockerMessage: string
  pending: PendingGithubGraphAction
  plans: DirtyTreeRepairPlan[]
  selectedAction: DirtyTreeRepairAction
  errorMessage?: string
}

export type DirtyTreeRepairMutationResult = {
  ok: boolean
  message: string
  branch?: string | null
}

export type DirtyTreeRepairOps = {
  stash: (message: string) => Promise<DirtyTreeRepairMutationResult>
  commit: (message: string) => Promise<DirtyTreeRepairMutationResult>
}

export type PendingActionOps = {
  checkout: (branch: string) => Promise<DirtyTreeRepairMutationResult>
  push: (branch: string) => Promise<DirtyTreeRepairMutationResult>
  pull: (branch: string) => Promise<DirtyTreeRepairMutationResult>
  rollback: (branch: string) => Promise<DirtyTreeRepairMutationResult>
  revert: (sha: string) => Promise<DirtyTreeRepairMutationResult>
}

export function classifyGithubGraphBlocker(
  message: string | null | undefined,
  code?: string | null,
): GithubGraphRecoveryKind | null {
  if (code === 'WORKING_TREE_DIRTY') return 'working-tree-dirty'
  if (code === 'MERGE_CONFLICT') return 'merge-conflict'
  if (!message) return null
  const m = message.toLowerCase()
  if (
    m.includes('working tree is dirty') ||
    m.includes('commit or stash') ||
    (m.includes('dirty') &&
      (m.includes('before') || m.includes('stash') || m.includes('commit'))) ||
    // Localized UI copy must not be required, but keep zh phrases as a safety net.
    m.includes('未提交更改') ||
    m.includes('提交或 stash') ||
    m.includes('提交或暂存')
  ) {
    return 'working-tree-dirty'
  }
  if (
    m.includes('conflict') ||
    m.includes('merge failed') ||
    m.includes('revert failed')
  ) {
    return 'merge-conflict'
  }
  return null
}

export function resolveGithubGraphBlocker(input: {
  kind?: GithubGraphRecoveryKind | null
  code?: string | null
  message?: string | null
}): GithubGraphRecoveryKind | null {
  if (input.kind === 'working-tree-dirty' || input.kind === 'merge-conflict') {
    return input.kind
  }
  return classifyGithubGraphBlocker(input.message, input.code)
}

export function isGithubGraphAgentRecoverable(
  message: string | null | undefined,
  code?: string | null,
): boolean {
  return classifyGithubGraphBlocker(message, code) !== null
}

function pendingHint(pending: PendingGithubGraphAction): string {
  switch (pending.type) {
    case 'checkout':
      return `After the tree is clean, the user intends to check out branch "${pending.branch}".`
    case 'push':
      return `After the tree is clean, the user intends to push branch "${pending.branch}".`
    case 'pull':
      return `After the tree is clean, the user intends to pull branch "${pending.branch}" (ff-only).`
    case 'rollback':
      return `After the tree is clean, the user intends to hard-reset branch "${pending.branch}".`
    case 'revert':
      return `After the tree is clean, the user intends to safely revert commit ${pending.sha.slice(0, 12)}.`
    case 'none':
      return 'After the tree is clean, stop — the user will continue in the GitHub Graph.'
  }
}

function defaultWipMessage(pending: PendingGithubGraphAction): string {
  switch (pending.type) {
    case 'checkout':
      return `WIP: save before checkout ${pending.branch}`
    case 'push':
      return `WIP: save before push ${pending.branch}`
    case 'pull':
      return `WIP: save before pull ${pending.branch}`
    case 'rollback':
      return `WIP: save before rollback ${pending.branch}`
    case 'revert':
      return `WIP: save before revert ${pending.sha.slice(0, 12)}`
    case 'none':
      return 'WIP: save uncommitted changes for GitHub Graph'
  }
}

/**
 * Propose recoverable dirty-tree plans. Does not mutate the workspace.
 * Stash is recommended (least destructive / fully recoverable).
 */
export function proposeDirtyTreeRepairPlans(input: {
  pending: PendingGithubGraphAction
  branch?: string | null
}): DirtyTreeRepairPlan[] {
  const wip = defaultWipMessage(input.pending)
  const branchLabel = input.branch?.trim() || 'current branch'
  return [
    {
      action: 'stash',
      title: 'Stash changes',
      summary: `Stash uncommitted work on ${branchLabel}, then continue. Restore later with git stash pop.`,
      message: wip,
      recommended: true,
    },
    {
      action: 'commit',
      title: 'Commit changes',
      summary: `Create a local WIP commit on ${branchLabel} with message "${wip}".`,
      message: wip,
      recommended: false,
    },
  ]
}

/** Open a repair session in awaiting-confirm — never mutates. */
export function beginDirtyTreeRepairSession(input: {
  blockerMessage: string
  pending?: PendingGithubGraphAction
  branch?: string | null
  /** Prefer when the caller already knows the blocker (e.g. model.dirty). */
  kind?: GithubGraphRecoveryKind | null
  /** Stable code from workspace git mutation APIs. */
  code?: string | null
}): DirtyTreeRepairSession | null {
  const kind = resolveGithubGraphBlocker({
    kind: input.kind,
    code: input.code,
    message: input.blockerMessage,
  })
  // Confirm-then-execute repair covers dirty-tree blockers (stash/commit).
  if (kind !== 'working-tree-dirty') return null
  const pending = input.pending ?? { type: 'none' }
  const plans = proposeDirtyTreeRepairPlans({
    pending,
    branch: input.branch,
  })
  const selected =
    plans.find((plan) => plan.recommended)?.action ?? plans[0]?.action ?? 'stash'
  return {
    phase: 'awaiting-confirm',
    kind,
    blockerMessage: input.blockerMessage,
    pending,
    plans,
    selectedAction: selected,
  }
}

export function selectDirtyTreeRepairAction(
  session: DirtyTreeRepairSession,
  action: DirtyTreeRepairAction,
): DirtyTreeRepairSession {
  if (session.phase !== 'awaiting-confirm' && session.phase !== 'failed') {
    return session
  }
  if (!session.plans.some((plan) => plan.action === action)) return session
  return { ...session, selectedAction: action, errorMessage: undefined }
}

/** Cancel before confirm — workspace stays unchanged; pending action is dropped. */
export function cancelDirtyTreeRepairSession(
  session: DirtyTreeRepairSession,
): DirtyTreeRepairSession {
  return {
    ...session,
    phase: 'cancelled',
    pending: { type: 'none' },
    errorMessage: undefined,
  }
}

export function markDirtyTreeRepairExecuting(
  session: DirtyTreeRepairSession,
): DirtyTreeRepairSession {
  if (session.phase !== 'awaiting-confirm') return session
  return { ...session, phase: 'executing', errorMessage: undefined }
}

export function markDirtyTreeRepairFailed(
  session: DirtyTreeRepairSession,
  errorMessage: string,
): DirtyTreeRepairSession {
  return {
    ...session,
    phase: 'failed',
    errorMessage,
  }
}

export function markDirtyTreeRepairDone(
  session: DirtyTreeRepairSession,
): DirtyTreeRepairSession {
  return {
    ...session,
    phase: 'done',
    errorMessage: undefined,
  }
}

export function selectedDirtyTreeRepairPlan(
  session: DirtyTreeRepairSession,
): DirtyTreeRepairPlan | null {
  return (
    session.plans.find((plan) => plan.action === session.selectedAction) ?? null
  )
}

/**
 * Execute the confirmed plan only. Caller must have already moved to
 * `executing` after explicit user confirmation.
 */
export async function executeConfirmedDirtyTreeRepair(
  session: DirtyTreeRepairSession,
  ops: DirtyTreeRepairOps,
): Promise<DirtyTreeRepairMutationResult> {
  if (session.phase !== 'executing') {
    return {
      ok: false,
      message: 'Repair is not confirmed for execution.',
    }
  }
  const plan = selectedDirtyTreeRepairPlan(session)
  if (!plan) {
    return { ok: false, message: 'No repair plan selected.' }
  }
  if (plan.action === 'stash') {
    return ops.stash(plan.message)
  }
  return ops.commit(plan.message)
}

/** Resume the original blocked graph action after a clean tree. */
export async function resumePendingGithubGraphAction(
  pending: PendingGithubGraphAction,
  ops: PendingActionOps,
): Promise<DirtyTreeRepairMutationResult> {
  switch (pending.type) {
    case 'checkout':
      return ops.checkout(pending.branch)
    case 'push':
      return ops.push(pending.branch)
    case 'pull':
      return ops.pull(pending.branch)
    case 'rollback':
      return ops.rollback(pending.branch)
    case 'revert':
      return ops.revert(pending.sha)
    case 'none':
      return { ok: true, message: 'Working tree is clean.' }
  }
}

/** Prompt sent automatically — do not require the user to type this. */
export function buildGithubGraphRecoveryPrompt(input: {
  kind: GithubGraphRecoveryKind
  blockerMessage: string
  pending: PendingGithubGraphAction
  defaultBranch?: string | null
}): string {
  const defaultBranch = input.defaultBranch?.trim() || 'main'
  const intent = pendingHint(input.pending)

  if (input.kind === 'working-tree-dirty') {
    return [
      'GitHub Graph is blocked by a dirty working tree.',
      `Error: ${input.blockerMessage}`,
      '',
      'Fix this so branch operations can continue. Prefer the least-destructive option that restores a clean tree:',
      '1. If changes are meaningful work-in-progress: create a short commit on the current branch (or stash with a clear message if committing is wrong).',
      '2. If changes are accidental/noise: stash or discard only clearly safe junk — do not delete real work without checking.',
      '3. Do not force-push. Do not switch away from the current branch unless required to finish the cleanup.',
      `4. Default branch for context: ${defaultBranch}.`,
      '',
      intent,
      '',
      'When done, leave the working tree clean (`git status` should show no uncommitted changes).',
    ].join('\n')
  }

  if (input.kind === 'merge-conflict') {
    return [
      'GitHub Graph hit a git conflict while mutating the repository.',
      `Error: ${input.blockerMessage}`,
      '',
      'Resolve or abort the conflict safely so the user can continue graph operations.',
      'Prefer aborting an in-progress revert/merge if the user did not intentionally start a conflicted edit, then restore a clean tree.',
      'Do not force-push.',
      '',
      intent,
    ].join('\n')
  }

  return [
    'GitHub Graph is blocked by a git error.',
    `Error: ${input.blockerMessage}`,
    '',
    'Inspect git status and fix the blocker with the smallest safe change so the graph can continue.',
    'Do not force-push unless the user already started a confirmed destructive reset.',
    '',
    intent,
  ].join('\n')
}
