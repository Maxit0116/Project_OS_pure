/**
 * DEV-ONLY Session Graph sample store.
 * Delete with `sample/` before shipping.
 */
import { create } from 'zustand'
import { useChatSessionStore } from '../../../state/chatSessionStore'
import {
  clearSampleSessions,
  isSessionGraphSampleActive,
  setSessionGraphSampleActive,
} from '../../../state/sampleSessionRegistry'
import { useSessionSweepStore } from '../../../state/sessionSweepStore'
import { useSessionWorkspaceStore } from '../../../state/sessionWorkspaceStore'
import { useWorkbenchStore } from '../../../state/workbenchStore'
import {
  buildSessionGraphSampleSnapshot,
  SAMPLE_GRAPH,
  sessionGraphSampleLayoutKey,
  type SessionGraphSampleScenario,
  type SessionGraphSampleSnapshot,
} from './sessionGraphSampleData'
import {
  clearSessionGraphSampleSandbox,
  installSessionGraphSampleClient,
  listSessionGraphSampleWorkspaceDocs,
  seedSessionGraphSampleSandbox,
  uninstallSessionGraphSampleClient,
} from './sessionGraphSampleSandbox'
import { clearNestedSampleState } from '../sessionGraphNestedStorage'
import {
  emptySessionGraphCanvasLayout,
  saveSessionGraphCanvasLayout,
} from '../sessionGraphCanvasLayout'
import { saveSessionGraphRailLayout } from '../sessionGraphRailLayout'

interface PreviousWorkbench {
  sessionId: string | null
  heads: ReturnType<typeof useChatSessionStore.getState>['heads']
  pinnedIds: string[]
  docsByGraphId: ReturnType<typeof useSessionWorkspaceStore.getState>['docsByGraphId']
  pendingTidyPlan: ReturnType<typeof useSessionSweepStore.getState>['pendingTidyPlan']
  pendingPlan: ReturnType<typeof useSessionSweepStore.getState>['pendingPlan']
}

interface SessionGraphSampleState {
  enabled: boolean
  scenario: SessionGraphSampleScenario
  snapshot: SessionGraphSampleSnapshot
  seedEpoch: number
  previous: PreviousWorkbench | null
  enable: (scenario?: SessionGraphSampleScenario) => Promise<void>
  disable: () => Promise<void>
  setScenario: (scenario: SessionGraphSampleScenario) => Promise<void>
  openSample: (scenario?: SessionGraphSampleScenario) => Promise<void>
  resetScenario: () => Promise<void>
}

function currentSnapshot(
  scenario: SessionGraphSampleScenario,
): SessionGraphSampleSnapshot {
  const { locale, project } = useWorkbenchStore.getState()
  return buildSessionGraphSampleSnapshot(
    scenario,
    locale,
    project?.projectId ?? 'sample_project',
  )
}

async function applySnapshot(snapshot: SessionGraphSampleSnapshot): Promise<void> {
  seedSessionGraphSampleSandbox({
    records: snapshot.records,
    workspaceDocs: snapshot.workspaceDocs,
    lastActiveId: snapshot.focusSessionId,
  })

  const docsByGraphId: Record<string, (typeof snapshot.workspaceDocs)[number]> = {}
  for (const doc of snapshot.workspaceDocs) docsByGraphId[doc.graphId] = doc
  const projectId = useWorkbenchStore.getState().project?.projectId
  useSessionWorkspaceStore.setState({
    docsByGraphId,
    pendingPlan: null,
    matchSuggestion: null,
    focusByGraphId: snapshot.focusGraphId
      ? { [snapshot.focusGraphId]: snapshot.focusWorkspaceId }
      : {},
  })

  useSessionSweepStore.setState({
    pendingTidyPlan: snapshot.tidyPlan,
    pendingPlan: snapshot.sweepPlan,
    centerSheet:
      snapshot.scenario === 'hygiene' && snapshot.tidyPlan ? { type: 'tidy' } : null,
  })

  if (projectId) {
    const layoutKey = sessionGraphSampleLayoutKey(projectId)
    saveSessionGraphRailLayout(layoutKey, snapshot.railLayout)
    saveSessionGraphCanvasLayout(layoutKey, emptySessionGraphCanvasLayout())
    clearNestedSampleState(layoutKey)
    // The previous canvas flushes its state when React unmounts it.
    window.setTimeout(() => clearNestedSampleState(layoutKey), 0)
  }

  useWorkbenchStore.setState({
    centerTab: 'sessions',
    leftPanelOpen: true,
    // Keep the canvas as the sample hero so branched cards stay visible.
    // Live / pending confirmation is the scenario that opens chat.
    rightPanelOpen: snapshot.scenario === 'live',
    rightPanelTab: 'chat',
  })

  const chat = useChatSessionStore.getState()
  if (snapshot.focusSessionId) {
    await chat.switchSession(snapshot.focusSessionId)
    if (snapshot.scenario === 'live') {
      await chat.openSessionAtPendingConfirmation(snapshot.focusSessionId)
    }
    return
  }
  await chat.createSession({ seedWelcome: false, activate: true, chatMode: 'deeptalk' })
}

export const useSessionGraphSampleStore = create<SessionGraphSampleState>((set, get) => ({
  enabled: false,
  scenario: 'overview',
  snapshot: currentSnapshot('overview'),
  seedEpoch: 0,
  previous: null,

  enable: async (scenario = get().scenario) => {
    const chat = useChatSessionStore.getState()
    const workspace = useSessionWorkspaceStore.getState()
    const sweep = useSessionSweepStore.getState()
    if (!get().enabled) {
      set({
        previous: {
          sessionId: chat.activeSessionId,
          heads: chat.heads,
          pinnedIds: chat.pinnedIds,
          docsByGraphId: workspace.docsByGraphId,
          pendingTidyPlan: sweep.pendingTidyPlan,
          pendingPlan: sweep.pendingPlan,
        },
      })
    }
    const snapshot = currentSnapshot(scenario)
    setSessionGraphSampleActive(true)
    installSessionGraphSampleClient()
    set({
      enabled: true,
      scenario,
      snapshot,
      seedEpoch: get().seedEpoch + 1,
    })
    await applySnapshot(snapshot)
  },

  disable: async () => {
    const previous = get().previous
    set({ enabled: false, previous: null })
    setSessionGraphSampleActive(false)
    uninstallSessionGraphSampleClient()
    clearSessionGraphSampleSandbox()
    clearSampleSessions()
    useSessionSweepStore.setState({
      pendingTidyPlan: previous?.pendingTidyPlan ?? null,
      pendingPlan: previous?.pendingPlan ?? null,
      centerSheet: null,
    })
    useSessionWorkspaceStore.setState({
      docsByGraphId: previous?.docsByGraphId ?? {},
      pendingPlan: null,
      matchSuggestion: null,
    })
    const chat = useChatSessionStore.getState()
    useChatSessionStore.setState({
      heads: previous?.heads ?? chat.heads.filter((head) => !head.id.startsWith('sample_session_graph_')),
      pinnedIds: previous?.pinnedIds ?? chat.pinnedIds,
    })
    try {
      if (previous?.sessionId) await chat.switchSession(previous.sessionId)
    } catch (error) {
      console.error('[session-graph-sample] could not restore the previous session', error)
    }
    const projectId = useWorkbenchStore.getState().project?.projectId
    if (projectId) {
      void useSessionWorkspaceStore.getState().loadForProject()
      void useChatSessionStore.getState().loadForWorkspace()
    }
  },

  setScenario: async (scenario) => {
    if (!get().enabled) {
      set({ scenario, snapshot: currentSnapshot(scenario) })
      return
    }
    const snapshot = currentSnapshot(scenario)
    set({
      scenario,
      snapshot,
      seedEpoch: get().seedEpoch + 1,
    })
    await applySnapshot(snapshot)
  },

  openSample: async (scenario = get().scenario) => {
    await get().enable(scenario)
  },

  resetScenario: async () => {
    await get().setScenario(get().scenario)
  },
}))

export function sessionGraphSampleEnabled(): boolean {
  return Boolean(import.meta.env.DEV) && useSessionGraphSampleStore.getState().enabled
}

export function sessionGraphSampleFocusGraphId(): string {
  return SAMPLE_GRAPH.checkout
}

export { isSessionGraphSampleActive, listSessionGraphSampleWorkspaceDocs }
