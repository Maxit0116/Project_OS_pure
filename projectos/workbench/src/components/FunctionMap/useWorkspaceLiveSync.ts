import { useEffect, useRef } from 'react'
import { isStreamingDeltaEvent } from '@contracts/index'
import {
  buildWorktreeOverlay,
  rebuildExecutionOverlay,
  setAgentMetaOnOverlay,
} from '../../../../services/live-graph/index.js'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useWorkbenchStore } from '../../state/workbenchStore'

const MAX_BACKGROUND_SESSIONS = 6

/**
 * Hydrates and streams background concurrent agent runs from other chat sessions
 * plus active isolated git worktrees into `liveOverlaysByRootRunId`.
 */
export function useWorkspaceLiveSync(): void {
  const projectId = useWorkbenchStore((s) => s.project?.projectId ?? null)
  const activeRunId = useWorkbenchStore((s) => s.activeRunId)
  const showOverlay = useWorkbenchStore((s) => s.liveGraphShowOverlay)
  const syncNonce = useWorkbenchStore((s) => s.liveGraphSyncNonce)
  const heads = useChatSessionStore((s) => s.heads)
  const subscriptionsRef = useRef<Map<string, { dispose: () => void }>>(new Map())

  // Clean up all background subscriptions when project changes or unmounts.
  useEffect(() => {
    const subs = subscriptionsRef.current
    return () => {
      for (const sub of subs.values()) {
        try {
          sub.dispose()
        } catch {
          // ignore dispose error
        }
      }
      subs.clear()
    }
  }, [projectId])

  useEffect(() => {
    if (!projectId || !showOverlay) return
    let cancelled = false

    const sync = async () => {
      const store = useWorkbenchStore.getState()
      const { client, graph } = store
      if (!client) return
      const fileIndex = graph?.fileIndex ?? []

      // 1. Discover concurrent / recent sessions with active runs.
      const candidates = heads
        .filter(
          (head) =>
            !head.isArchived &&
            (head.status === 'running' ||
              head.status === 'awaiting_review' ||
              head.status === 'error'),
        )
        .sort((a, b) => b.lastUpdatedAt.localeCompare(a.lastUpdatedAt))
        .slice(0, MAX_BACKGROUND_SESSIONS)

      if (typeof client.getChatSession === 'function') {
        await Promise.allSettled(
          candidates.map(async (head) => {
            if (cancelled) return
            const record = await client.getChatSession(projectId, head.id)
            if (cancelled || !record) return
            const runId = record.snapshot?.activeRunId
            if (!runId || runId === activeRunId) return

            const currentRegistry = useWorkbenchStore.getState().liveOverlaysByRootRunId
            if (!currentRegistry[runId] && typeof client.getAgentRunEvents === 'function') {
              try {
                const events = await client.getAgentRunEvents(runId)
                if (cancelled) return
                let overlay = rebuildExecutionOverlay(events, fileIndex, runId)
                if (overlay && Object.keys(overlay.activitiesById).length > 0) {
                  if (head.title.trim() || head.id) {
                    overlay = setAgentMetaOnOverlay(overlay, runId, {
                      ...(head.title.trim() ? { title: head.title.trim() } : {}),
                      sessionId: head.id,
                    })
                  }
                  useWorkbenchStore.getState().upsertLiveGraphOverlay(overlay)
                }
              } catch {
                // Stale or missing run; skip silently.
              }
            }

            if (
              head.status === 'running' &&
              !subscriptionsRef.current.has(runId) &&
              typeof client.streamAgentRun === 'function'
            ) {
              const disposable = client.streamAgentRun(runId, (event) => {
                if (cancelled) return
                // Token deltas are chat UI only — Live Graph overlays need durable run events.
                if (isStreamingDeltaEvent(event)) return
                useWorkbenchStore
                  .getState()
                  .applyBackgroundRunEventToLiveGraph(runId, event)
              })
              subscriptionsRef.current.set(runId, disposable)
            }
          }),
        )
      }

      // 2. Discover active isolated git worktrees (external/CLI agents).
      if (
        !cancelled &&
        typeof client.listAgentWorktrees === 'function' &&
        typeof client.getAgentWorktreeDiff === 'function'
      ) {
        try {
          const worktrees = await client.listAgentWorktrees(projectId)
          if (cancelled) return
          const registry = useWorkbenchStore.getState().liveOverlaysByRootRunId
          const activeOverlay = useWorkbenchStore.getState().executionOverlay
          const trackedRuns = new Set<string>([
            ...Object.keys(registry),
            ...(activeOverlay ? [activeOverlay.runId] : []),
          ])

          await Promise.allSettled(
            worktrees
              .filter(
                (wt) =>
                  wt.status === 'active' &&
                  (!wt.boundRunId || !trackedRuns.has(wt.boundRunId)),
              )
              .map(async (wt) => {
                const diffText = await client.getAgentWorktreeDiff(projectId, wt.id)
                if (cancelled) return
                const overlay = buildWorktreeOverlay(wt, diffText, fileIndex)
                if (overlay) {
                  useWorkbenchStore.getState().upsertLiveGraphOverlay(overlay)
                }
              }),
          )
        } catch {
          // Worktree listing is optional; ignore errors.
        }
      }
    }

    void sync()
    return () => {
      cancelled = true
    }
  }, [projectId, activeRunId, showOverlay, syncNonce, heads])
}
