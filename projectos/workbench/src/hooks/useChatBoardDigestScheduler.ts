import { useEffect, useRef } from 'react'
import { shouldRunChatDigest } from '../../../services/reminder-graph/chat-digest.js'
import { useTeamBoardStore } from '../state/teamBoardStore'
import { useWorkbenchStore } from '../state/workbenchStore'

/** Poll every 2 minutes to match the configured local HH:mm window with catch-up. */
const CHAT_DIGEST_POLL_MS = 2 * 60 * 1000

export function useChatBoardDigestScheduler() {
  const phase = useWorkbenchStore((s) => s.phase)
  const projectId = useWorkbenchStore((s) => s.project?.projectId ?? null)
  const loadForWorkspace = useTeamBoardStore((s) => s.loadForWorkspace)
  const runDigestNow = useTeamBoardStore((s) => s.runDigestNow)
  const runningRef = useRef(false)

  useEffect(() => {
    if (phase !== 'ready' || !projectId) return undefined

    let cancelled = false
    const checkAndRun = async () => {
      if (runningRef.current || cancelled) return
      runningRef.current = true
      try {
        const state = useTeamBoardStore.getState()
        if (state.loadedProjectId !== projectId) {
          await loadForWorkspace()
        }
        if (cancelled) return
        const doc = useTeamBoardStore.getState().document
        if (
          !shouldRunChatDigest({
            schedule: doc.schedule,
            lastRunLocalDate: doc.lastRunLocalDate,
          })
        ) {
          return
        }
        await runDigestNow({ source: 'scheduled' })
      } finally {
        runningRef.current = false
      }
    }

    void checkAndRun()
    const timer = window.setInterval(() => {
      void checkAndRun()
    }, CHAT_DIGEST_POLL_MS)

    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [phase, projectId, loadForWorkspace, runDigestNow])
}
