import { describe, expect, it, vi } from 'vitest'
import {
  beginDirtyTreeRepairSession,
  buildGithubGraphRecoveryPrompt,
  cancelDirtyTreeRepairSession,
  classifyGithubGraphBlocker,
  executeConfirmedDirtyTreeRepair,
  isGithubGraphAgentRecoverable,
  markDirtyTreeRepairDone,
  markDirtyTreeRepairExecuting,
  markDirtyTreeRepairFailed,
  proposeDirtyTreeRepairPlans,
  resolveGithubGraphBlocker,
  resumePendingGithubGraphAction,
  selectDirtyTreeRepairAction,
} from './githubGraphAgentRecovery'

describe('githubGraphAgentRecovery', () => {
  it('classifies dirty working tree messages', () => {
    expect(
      classifyGithubGraphBlocker(
        'Working tree is dirty. Commit or stash changes before switching branches.',
      ),
    ).toBe('working-tree-dirty')
    expect(
      isGithubGraphAgentRecoverable(
        'Working tree is dirty — commit or stash before checkout.',
      ),
    ).toBe(true)
  })

  it('classifies zh dirtyBlocked UI copy without requiring English phrases', () => {
    expect(
      classifyGithubGraphBlocker(
        '工作区有未提交更改 — 请先提交或 stash 再切换分支。',
      ),
    ).toBe('working-tree-dirty')
    expect(
      classifyGithubGraphBlocker(
        '工作区有未提交更改 — 请先提交或暂存后再继续。',
      ),
    ).toBe('working-tree-dirty')
    expect(
      beginDirtyTreeRepairSession({
        blockerMessage: '工作区有未提交更改 — 请先提交或 stash 再切换分支。',
        pending: { type: 'none' },
      })?.phase,
    ).toBe('awaiting-confirm')
  })

  it('prefers structured kind/code over message heuristics', () => {
    expect(
      resolveGithubGraphBlocker({
        kind: 'working-tree-dirty',
        message: 'Sign in with GitHub',
      }),
    ).toBe('working-tree-dirty')
    expect(
      classifyGithubGraphBlocker('anything localized', 'WORKING_TREE_DIRTY'),
    ).toBe('working-tree-dirty')
    expect(
      beginDirtyTreeRepairSession({
        blockerMessage: '工作区有未提交更改 — 请先提交或 stash 再切换分支。',
        kind: 'working-tree-dirty',
        pending: {
          type: 'checkout',
          branch: 'feat/x',
          nodeId: 'branch:feat/x',
        },
      })?.pending,
    ).toEqual({
      type: 'checkout',
      branch: 'feat/x',
      nodeId: 'branch:feat/x',
    })
  })

  it('classifies conflict messages', () => {
    expect(
      classifyGithubGraphBlocker(
        'Revert failed (often conflicts): could not apply',
      ),
    ).toBe('merge-conflict')
    expect(classifyGithubGraphBlocker('x', 'MERGE_CONFLICT')).toBe(
      'merge-conflict',
    )
  })

  it('ignores unrelated errors', () => {
    expect(classifyGithubGraphBlocker('Sign in with GitHub')).toBeNull()
    expect(isGithubGraphAgentRecoverable('Could not push branch.')).toBe(false)
  })

  it('builds a recovery prompt that mentions cleanup and pending checkout', () => {
    const prompt = buildGithubGraphRecoveryPrompt({
      kind: 'working-tree-dirty',
      blockerMessage: 'Working tree is dirty.',
      pending: { type: 'checkout', branch: 'feat/x', nodeId: 'branch:feat/x' },
      defaultBranch: 'main',
    })
    expect(prompt).toMatch(/dirty working tree/i)
    expect(prompt).toMatch(/feat\/x/)
    expect(prompt).toMatch(/Do not force-push/)
  })

  it('proposes stash (recommended) and commit without mutating', () => {
    const plans = proposeDirtyTreeRepairPlans({
      pending: { type: 'checkout', branch: 'feat/x', nodeId: 'branch:feat/x' },
      branch: 'main',
    })
    expect(plans.map((p) => p.action)).toEqual(['stash', 'commit'])
    expect(plans.find((p) => p.action === 'stash')?.recommended).toBe(true)
    expect(plans.find((p) => p.action === 'commit')?.message).toMatch(/feat\/x/)
  })

  it('begins a session in awaiting-confirm and keeps pending checkout', () => {
    const session = beginDirtyTreeRepairSession({
      blockerMessage:
        'Working tree is dirty. Commit or stash changes before switching branches.',
      pending: { type: 'checkout', branch: 'feat/x', nodeId: 'branch:feat/x' },
      branch: 'main',
    })
    expect(session).not.toBeNull()
    expect(session?.phase).toBe('awaiting-confirm')
    expect(session?.selectedAction).toBe('stash')
    expect(session?.pending).toEqual({
      type: 'checkout',
      branch: 'feat/x',
      nodeId: 'branch:feat/x',
    })
  })

  it('cancel leaves pending cleared and does not require mutation', () => {
    const session = beginDirtyTreeRepairSession({
      blockerMessage: 'Working tree is dirty — commit or stash before checkout.',
      pending: { type: 'checkout', branch: 'feat/x', nodeId: 'branch:feat/x' },
    })
    expect(session).not.toBeNull()
    const cancelled = cancelDirtyTreeRepairSession(session!)
    expect(cancelled.phase).toBe('cancelled')
    expect(cancelled.pending).toEqual({ type: 'none' })
  })

  it('confirm executes only after executing phase and resumes checkout', async () => {
    const session = beginDirtyTreeRepairSession({
      blockerMessage: 'Working tree is dirty — commit or stash before checkout.',
      pending: { type: 'checkout', branch: 'feat/x', nodeId: 'branch:feat/x' },
    })
    expect(session).not.toBeNull()

    const stash = vi.fn(async () => ({
      ok: true,
      message: 'Stashed',
    }))
    const commit = vi.fn(async () => ({
      ok: true,
      message: 'Committed',
    }))
    const checkout = vi.fn(async () => ({
      ok: true,
      message: 'Checked out feat/x',
      branch: 'feat/x',
    }))

    const blocked = await executeConfirmedDirtyTreeRepair(session!, {
      stash,
      commit,
    })
    expect(blocked.ok).toBe(false)
    expect(stash).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()

    const selected = selectDirtyTreeRepairAction(session!, 'stash')
    const executing = markDirtyTreeRepairExecuting(selected)
    expect(executing.phase).toBe('executing')

    const repaired = await executeConfirmedDirtyTreeRepair(executing, {
      stash,
      commit,
    })
    expect(repaired.ok).toBe(true)
    expect(stash).toHaveBeenCalledOnce()
    expect(commit).not.toHaveBeenCalled()

    const done = markDirtyTreeRepairDone(executing)
    expect(done.phase).toBe('done')

    const resumed = await resumePendingGithubGraphAction(executing.pending, {
      checkout,
      push: vi.fn(),
      pull: vi.fn(),
      rollback: vi.fn(),
      revert: vi.fn(),
    })
    expect(resumed.ok).toBe(true)
    expect(checkout).toHaveBeenCalledWith('feat/x')
  })

  it('failure marks session failed and keeps changes recoverable (no resume)', async () => {
    const session = beginDirtyTreeRepairSession({
      blockerMessage: 'Working tree is dirty — commit or stash before checkout.',
      pending: { type: 'checkout', branch: 'feat/x', nodeId: 'branch:feat/x' },
    })
    const executing = markDirtyTreeRepairExecuting(session!)
    const stash = vi.fn(async () => ({
      ok: false,
      message: 'Stash failed: index.lock',
    }))
    const result = await executeConfirmedDirtyTreeRepair(executing, {
      stash,
      commit: vi.fn(),
    })
    expect(result.ok).toBe(false)
    const failed = markDirtyTreeRepairFailed(executing, result.message)
    expect(failed.phase).toBe('failed')
    expect(failed.errorMessage).toMatch(/Stash failed/)
    expect(failed.pending.type).toBe('checkout')
  })

  it('commit plan runs commit ops when selected and confirmed', async () => {
    const session = beginDirtyTreeRepairSession({
      blockerMessage: 'Working tree is dirty — commit or stash before checkout.',
      pending: { type: 'none' },
      branch: 'main',
    })
    const withCommit = selectDirtyTreeRepairAction(session!, 'commit')
    const executing = markDirtyTreeRepairExecuting(withCommit)
    const commit = vi.fn(async (message: string) => ({
      ok: true,
      message: `Committed: ${message}`,
    }))
    const result = await executeConfirmedDirtyTreeRepair(executing, {
      stash: vi.fn(),
      commit,
    })
    expect(result.ok).toBe(true)
    expect(commit).toHaveBeenCalledOnce()
    expect(commit.mock.calls[0]?.[0]).toMatch(/WIP/)
  })
})
