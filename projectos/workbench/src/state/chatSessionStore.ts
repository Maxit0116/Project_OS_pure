import type {
  ChatSessionHead,
  ChatSessionRecord,
  SessionContextDigest,
  SessionGraphPlacement,
} from '@contracts/index'
import {
  composerPinFromLegacyMode,
  demoteChatSessionToMisc,
  emptyComposerDraft,
  extractSubtreeToNewGraph,
  mergeSessionGraphs,
  normalizeChatSessionMode,
  orderSessionIdsForDeletion,
  placeChatSessionOnGraph,
  preserveChatSessionContext,
  shouldDisposeEmptySessionRecord,
  withSessionGraphHeadProjection,
} from '@contracts/index'
import { create } from 'zustand'
import { isDesktopApp, resolveClientMode } from '../data/clientMode'
import {
  createSampleChatSessionFixtures,
  sampleActiveSessionId,
  samplePinnedSessionId,
} from '../fixtures/sampleChatSessions'
import { getStoreMessage } from '../i18n/storeMessages'
import {
  getSampleSession,
  hasSampleSessions,
  isSampleSession,
  isSessionGraphSampleActive,
  sampleSessionHeads,
} from './sampleSessionRegistry'
import { applyRunEventsToState } from './handleRunEvent'
import {
  buildChatSessionRecord,
  buildResetMessages,
  buildWelcomeMessages,
  hydrateChatSessionState,
} from './chatSessionSync'
import { reconcileStaleFlowStatus, useWorkbenchStore, type ChatMode } from './workbenchStore'
import { selectPendingChangesDrawerVisible } from './pendingChangesDrawer'
import {
  earliestPendingConfirmation,
  pendingConfirmInputFromRecord,
  type PendingConfirmTarget,
} from './sessionPendingConfirmation'
import {
  centerTabFromCanvasOverlay,
  type CenterTab,
} from './centerTabs'
import {
  clearLeftPanelOverlaySnapshot,
  graphTabVisibility,
  syncLeftPanelWithOverlayTransition,
} from './overlaySidebarFocus'

const PERSIST_DEBOUNCE_MS = 500
const TITLE_SUMMARIZE_DEBOUNCE_MS = 1500
/** Sessions removed in this renderer turn — persist must not upsert them back. */
const deletedSessionIds = new Set<string>()
const persistInFlight = new Set<Promise<void>>()

async function waitForPersistInFlight(): Promise<void> {
  while (persistInFlight.size > 0) {
    await Promise.all([...persistInFlight])
  }
}

function cancelPendingPersistFor(sessionId: string): void {
  if (scheduledPersistSessionId !== sessionId) return
  if (persistTimer) {
    clearTimeout(persistTimer)
    persistTimer = null
  }
  scheduledPersistSessionId = null
}

/** Legacy keys — overlays must not auto-restore; clear on boot / project open. */
const CANVAS_OVERLAY_KEY = 'projectos_canvas_overlay'
const SESSION_GRAPH_OPEN_KEY = 'projectos_session_graph_open'

export type CanvasOverlay =
  | 'none'
  | 'session'
  | 'loop'
  | 'browser'
  | 'spatial'
  | 'agent-flow'
  | 'github'
  | 'marketplace'
  | 'diagram'
  | 'wireframe'
  | 'reminder'
  | 'settings'

/** Suppresses auto-open while a run id is not known yet (Ask / Plan still starting). */
const AGENT_FLOW_DISMISS_IDLE = '__agent_flow_idle__'

/**
 * Center GraphOverlayFrame panels are session-ephemeral: C4 is the default
 * center surface until the user (or an in-session run) opens an overlay.
 * Never restore a previous overlay from localStorage on boot / project open.
 */
function clearPersistedCanvasOverlay(): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(CANVAS_OVERLAY_KEY)
    localStorage.removeItem(SESSION_GRAPH_OPEN_KEY)
  } catch {
    /* ignore quota and private-mode failures */
  }
}

clearPersistedCanvasOverlay()

let persistTimer: ReturnType<typeof setTimeout> | null = null
/** Session id captured when the debounced persist was scheduled. */
let scheduledPersistSessionId: string | null = null
let titleSummarizeTimer: ReturnType<typeof setTimeout> | null = null
/** Prevent concurrent forkSession races (slow summarize + switchSession). */
let forkSessionInFlight = false
/**
 * True after conversation activity schedules a persist. Leave-flush without this
 * flag must not bump lastUpdatedAt (keeps parallel working-set order stable).
 */
let activityDirty = false
/**
 * Bumped on intentional session navigation (switch / graph jump). A concurrent
 * `createSession({ activate: true })` that started earlier must not steal Chat
 * back to a fresh untitled empty shell after the jump has already landed.
 */
let sessionNavEpoch = 0
/** Bumped only by `openSessionAtMessage` so rapid strip jumps supersede stale reveals. */
let sessionJumpEpoch = 0
/**
 * Bumped when a session hydrate / Agent Flow jump starts, and when a workspace
 * opens. In-flight `restoreRunFlow` calls with an older epoch must not write
 * missing-run errors into the newly opened project.
 */
let runRestoreEpoch = 0

function bumpSessionNavEpoch(): number {
  sessionNavEpoch += 1
  return sessionNavEpoch
}

function bumpRunRestoreEpoch(): number {
  runRestoreEpoch += 1
  return runRestoreEpoch
}

/** Drop in-flight session run restores (e.g. while opening another workspace). */
export function invalidatePendingRunRestores(): void {
  bumpRunRestoreEpoch()
}

/** Silent GC for empty shells — no toast; caller must ensure session is not active. */
async function tryDeleteDisposableEmptySession(
  sessionId: string,
  heads: ChatSessionHead[],
  pinnedIds: string[],
): Promise<boolean> {
  const { client, project } = useWorkbenchStore.getState()
  if (!client || !project) return false

  const record = await client.getChatSession(project.projectId, sessionId)
  if (!record) return false
  if (!shouldDisposeEmptySessionRecord(record, heads, pinnedIds)) return false
  return client.deleteChatSession(project.projectId, sessionId)
}

/** Scope B / multi-pass prune of non-retained empty sessions via the API client. */
async function pruneDisposableEmptySessionsViaClient(
  retainSessionId: string | null,
): Promise<void> {
  const { client, project } = useWorkbenchStore.getState()
  if (!client || !project) return

  for (;;) {
    const index = await client.getChatSessionIndex(project.projectId)
    const candidates: string[] = []
    for (const head of index.heads) {
      if (retainSessionId && head.id === retainSessionId) continue
      const record = await client.getChatSession(project.projectId, head.id)
      if (!record) continue
      if (
        shouldDisposeEmptySessionRecord(
          record,
          index.heads,
          index.pinnedIds,
        )
      ) {
        candidates.push(head.id)
      }
    }
    if (candidates.length === 0) break

    let passDeleted = 0
    for (const id of orderSessionIdsForDeletion(candidates, index.heads)) {
      const deleted = await client.deleteChatSession(project.projectId, id)
      if (deleted) passDeleted += 1
    }
    if (passDeleted === 0) break
  }
}

interface ChatSessionStore {
  heads: ChatSessionHead[]
  pinnedIds: string[]
  activeSessionId: string | null
  historyOpen: boolean
  canvasOverlay: CanvasOverlay
  /**
   * Sessions center tab is current and no floating overlay covers it.
   * Kept for existing callers; no longer `canvasOverlay === 'session'`.
   */
  sessionGraphOpen: boolean
  /**
   * Loops center tab is current (Loop Graph product surface).
   * Decoupled from Organization v2 — do not open `'organization'` for Loops.
   */
  loopGraphOpen: boolean
  /** Organization v2 center tab is current. */
  organizationOpen: boolean
  /** Derived: canvasOverlay === 'browser'. Desktop-only surface. */
  browserOverlayOpen: boolean
  spatialCaptureOpen: boolean
  agentFlowOpen: boolean
  githubGraphOpen: boolean
  marketplaceOpen: boolean
  diagramGraphOpen: boolean
  wireframePackOpen: boolean
  reminderGraphOpen: boolean
  /**
   * Bumped by Compose Hub / Stage Dock git mutations so an open GitHub Graph
   * soft-reloads. Optional focus fields apply on the next reload.
   */
  githubGraphRefreshNonce: number
  githubGraphFocusBranch: string | null
  githubGraphFocusPrNumber: number | null
  /** Run id the user hid for this round. Auto-open skips that id until a new present. */
  agentFlowDismissedRunId: string | null
  inheritedDigest: SessionContextDigest | null
  /** True until the workspace conversation is hydrated. Empty messages during this window are not a real empty chat. */
  loading: boolean
  /** One-shot: after switchSession, ChatPanel scrolls to this message id. */
  pendingRevealMessageId: string | null
  /** Bumped on every openSessionAtMessage so same-id reveals still retrigger. */
  pendingRevealNonce: number
  /**
   * `direct` = same-session smooth travel from current scroll (nav-rail style).
   * `sweep` = cross-session: snap to nearer end, then smooth to the turn.
   */
  pendingRevealMotion: 'direct' | 'sweep'
  /**
   * One-shot: Session Graph 「等你确认」 lands on this ChatPanel gate
   * (decision / intent / refinement / plan / diff drawer).
   */
  pendingRevealConfirmTarget: PendingConfirmTarget | null
  /** Bumped with pendingRevealConfirmTarget so same-target jumps retrigger. */
  pendingRevealConfirmNonce: number
  /**
   * One-shot: Session Graph places a freshly forked child relative to its parent
   * (below vs aside) once layout is ready.
   */
  pendingSessionForkPlacement: {
    parentSessionId: string
    childSessionId: string
    placement: { forkLayout: 'below' | 'aside'; forkAnchorOffsetY?: number }
  } | null

  loadForWorkspace: () => Promise<void>
  clear: () => void
  setHistoryOpen: (open: boolean) => void
  toggleHistory: () => void
  setCanvasOverlay: (overlay: CanvasOverlay) => void
  /**
   * Keep legacy overlay open flags + session/loop visibility aligned with the
   * active CenterTab after the unified tab migration.
   */
  syncCenterTabBridges: (tab: CenterTab) => void
  setSessionGraphOpen: (open: boolean) => void
  toggleSessionGraph: () => void
  setLoopGraphOpen: (open: boolean) => void
  toggleLoopGraph: () => void
  setOrganizationOpen: (open: boolean) => void
  toggleOrganization: () => void
  setBrowserOverlayOpen: (open: boolean) => void
  toggleBrowserOverlay: () => void
  setSpatialCaptureOpen: (open: boolean) => void
  toggleSpatialCapture: () => void
  setAgentFlowOpen: (open: boolean) => void
  toggleAgentFlow: () => void
  setGithubGraphOpen: (open: boolean) => void
  toggleGithubGraph: () => void
  requestGithubGraphRefresh: (focus?: {
    branch?: string | null
    prNumber?: number | null
  }) => void
  clearGithubGraphFocus: () => void
  setMarketplaceOpen: (open: boolean) => void
  toggleMarketplace: () => void
  setDiagramGraphOpen: (open: boolean) => void
  toggleDiagramGraph: () => void
  setWireframePackOpen: (open: boolean) => void
  toggleWireframePack: () => void
  setReminderGraphOpen: (open: boolean) => void
  toggleReminderGraph: () => void
  /** User or command asked to see Agent Flow. Clears a previous dismiss. */
  presentAgentFlow: () => void
  /** Live run start. Stays closed when the user already dismissed this run. */
  openAgentFlowForRun: (runId: string | null) => void
  /** Close the Agent Flow card. A busy run will not auto-open again. */
  closeAgentFlow: () => void
  /** Open a session and optionally scroll to a message after load. */
  openSessionAtMessage: (sessionId: string, messageId?: string | null) => Promise<void>
  /**
   * Open AI Chat on `sessionId` and focus the earliest pending user confirmation.
   * Returns false when there is no real pending gate (no empty jump).
   */
  openSessionAtPendingConfirmation: (sessionId: string) => Promise<boolean>
  clearPendingRevealMessage: () => void
  clearPendingRevealConfirmTarget: () => void
  clearPendingSessionForkPlacement: () => void
  switchSession: (sessionId: string) => Promise<void>
  createSession: (options?: {
    seedWelcome?: boolean
    chatMode?: ChatMode
    draftInput?: string
    activate?: boolean
    /** Provisional title (e.g. mode name when switching modes). */
    title?: string
  }) => Promise<string>
  persistActiveSession: () => Promise<void>
  schedulePersist: () => void
  /**
   * Immediately project workbench messages/status onto the active head so
   * Session Graph strip + running state update before debounced persist lands.
   */
  syncActiveHeadFromWorkbench: () => void
  scheduleTitleSummarize: (sessionId?: string) => void
  summarizeSessionTitle: (sessionId: string) => Promise<void>
  setPinned: (sessionId: string, pinned: boolean) => Promise<void>
  setArchived: (sessionId: string, archived: boolean) => Promise<void>
  renameSession: (sessionId: string, title: string) => Promise<void>
  deleteSession: (sessionId: string) => Promise<boolean>
  setSessionForkRelation: (
    sessionId: string,
    relation: { forkLayout: 'below' | 'aside'; forkMessageId?: string; forkAnchorOffsetY?: number },
  ) => Promise<void>
  forkSession: (
    parentSessionId: string,
    forkMessageId?: string,
    layout?: { forkLayout?: 'below' | 'aside'; forkAnchorOffsetY?: number },
  ) => Promise<string | null>
  setSessionClassification: (
    sessionId: string,
    classification: 'topic' | 'misc',
  ) => Promise<void>
  /** Promote/demote with explicit graph placement (independent root, no parent). */
  placeSessionOnGraph: (
    sessionId: string,
    placement: SessionGraphPlacement | { mode: 'misc' },
  ) => Promise<ChatSessionHead | null>
  /** Extract a canvas node and its full subtree onto a brand-new graph. */
  extractSubtreeToGraph: (rootSessionId: string) => Promise<{
    newGraphId: string
    movedIds: string[]
  } | null>
  /** Merge every session from one graph into another. */
  mergeGraphs: (fromGraphId: string, toGraphId: string) => Promise<boolean>
  findWithAgent: (query: string) => Promise<void>
  resetForDemo: () => Promise<void>
}

function runRestoreStillCurrent(runId: string, epoch: number): boolean {
  return (
    epoch === runRestoreEpoch &&
    useWorkbenchStore.getState().activeRunId === runId
  )
}

function markAssociatedRunMissing(runId: string, epoch: number): void {
  // GC-6.6: missing durable run must look like an honest error — not the idle
  // empty "success" page that previously masqueraded as a jump.
  if (!runRestoreStillCurrent(runId, epoch)) return
  useWorkbenchStore.setState({
    activeRunId: runId,
    flowStatus: 'error',
    flowSteps: [],
    flowActions: [],
    flowCorrections: [],
    flowTransientTraces: [],
    flowDelegationEvents: [],
    refineLoading: false,
    runDisposable: null,
    error: `Agent run '${runId}' was not found`,
  })
}

/**
 * Session snapshots keep `activeRunId` after the durable run is gone (deleted,
 * never registered, or left behind when switching projects). Opening another
 * repo must heal that pointer quietly — a modal is only for an explicit jump.
 */
function clearStaleAssociatedRun(runId: string, epoch: number): void {
  if (!runRestoreStillCurrent(runId, epoch)) return
  const currentError = useWorkbenchStore.getState().error
  useWorkbenchStore.setState({
    activeRunId: null,
    flowStatus: 'idle',
    flowSteps: [],
    flowActions: [],
    flowCorrections: [],
    flowTransientTraces: [],
    flowDelegationEvents: [],
    refineLoading: false,
    runDisposable: null,
    error:
      typeof currentError === 'string' && currentError.includes(runId)
        ? null
        : currentError,
  })
  // Drop the dangling pointer so the next open of this project stays clean.
  useChatSessionStore.getState().schedulePersist()
}

type RestoreRunMissingBehavior = 'error' | 'clear'

async function restoreRunFlow(
  activeRunId: string,
  options?: { onMissing?: RestoreRunMissingBehavior; epoch?: number },
): Promise<void> {
  const onMissing = options?.onMissing ?? 'error'
  const epoch = options?.epoch ?? runRestoreEpoch
  const { client } = useWorkbenchStore.getState()
  if (!client) return
  let rootRunId = activeRunId
  try {
    const run = await client.getAgentRun(activeRunId)
    if (!runRestoreStillCurrent(activeRunId, epoch)) return
    rootRunId = run.rootRunId ?? run.runId
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? (error as { code?: string }).code
      : null
    if (code === 'run_not_found') {
      if (onMissing === 'clear') clearStaleAssociatedRun(activeRunId, epoch)
      else markAssociatedRunMissing(activeRunId, epoch)
      return
    }
    console.error('[chatSessionStore] failed to resolve run before restore', error)
    return
  }

  // The run's questions live on the server; the screen was just cleared of the previous conversation's.
  void useWorkbenchStore.getState().loadRunDecisions(rootRunId).then(() => {
    if (!runRestoreStillCurrent(activeRunId, epoch)) return
    void useWorkbenchStore.getState().loadRestoredPendingDecisions(rootRunId)
  })
  try {
    const events = await client.getAgentRunEvents(activeRunId)
    if (!runRestoreStillCurrent(activeRunId, epoch)) return
    if (events.length > 0) {
      useWorkbenchStore.setState((state) => ({
        ...state,
        ...applyRunEventsToState(state, events),
        activeRunId,
      }))
    }
    // Replaying the events leaves a run "running" from its start event on, and the saved status can be
    // stale too. The run on disk says where it actually ended: a finished run must not reopen with a Stop button.
    const current = useWorkbenchStore.getState()
    if (current.activeRunId === activeRunId && epoch === runRestoreEpoch) {
      const reconciled = await reconcileStaleFlowStatus(client, activeRunId, current.flowStatus)
      if (
        reconciled !== current.flowStatus &&
        runRestoreStillCurrent(activeRunId, epoch)
      ) {
        useWorkbenchStore.setState({ flowStatus: reconciled })
      }
    }
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? (error as { code?: string }).code
      : null
    if (code === 'run_not_found') {
      if (onMissing === 'clear') clearStaleAssociatedRun(activeRunId, epoch)
      else markAssociatedRunMissing(activeRunId, epoch)
      return
    }
    console.error('[chatSessionStore] failed to restore run flow', error)
  }
}

function applySessionToWorkbench(record: ChatSessionRecord): void {
  const hydrated = hydrateChatSessionState(record)
  const restoreEpoch = bumpRunRestoreEpoch()
  useChatSessionStore.setState({
    inheritedDigest: record.inheritedDigest ?? null,
  })
  const normalizedMode = normalizeChatSessionMode(hydrated.chatMode)
  useWorkbenchStore.setState({
    messages: hydrated.messages,
    composerDraft: hydrated.composerDraft,
    chatMode: normalizedMode,
    composerPin: composerPinFromLegacyMode(hydrated.chatMode),
    askSubMode:
      hydrated.chatMode === 'deeptalk' || normalizedMode === 'deeptalk'
        ? 'first_principles'
        : 'chat',
    pendingRefinement: hydrated.pendingRefinement,
    refinementConfirmed: hydrated.refinementConfirmed,
    pendingPlan: hydrated.pendingPlan,
    planConfirmed: hydrated.planConfirmed,
    latestAskTrace: hydrated.latestAskTrace,
    latestPlanTrace: hydrated.latestPlanTrace,
    debugSession: hydrated.debugSession,
    agentFlowSubject: hydrated.agentFlowSubject,
    flowStatus: hydrated.flowStatus,
    activeRunId: hydrated.activeRunId,
    activeCustomModeSkillId: hydrated.activeCustomModeSkillId,
    customModePreviousChatMode: hydrated.customModePreviousChatMode,
    activeAgentDefinitionId: hydrated.activeAgentDefinitionId,
    activeAgentDisplayName: null,
    conversationCheckpoints: hydrated.conversationCheckpoints,
    latestContextAssembly: hydrated.latestContextAssembly,
    flowSteps: [],
    flowActions: [],
    flowDelegationEvents: [],
    delegatedRunTraces: {},
    flowTransientTraces: [],
    flowCorrections: [],
    executionOverlay: null,
    liveGraphFocusTaskId: null,
    liveGraphPausedRunId: null,
    diffReady: false,
    diffReviewOnlyReason: null,
    diffUnmetRequirements: [],
    generatedDiff: null,
    applyResult: null,
    verificationResult: null,
    refineLoading: false,
    // The conversation's own intent card, if it was waiting for approval. The one of the conversation
    // that was left must not come along: it would keep Send disabled here (the card shows only in
    // Agent mode). Question cards belong to a run and are reloaded from it below.
    pendingIntent: hydrated.pendingIntent,
    runDecisions: [],
    decisionRootRunId: null,
    focusedDecisionId: null,
    decisionResolvingIds: [],
    restoredPendingDecisionIds: [],
    delegateLiveWaitSnapshot: null,
    // A previous project's missing-run modal must not survive into this hydrate.
    error: null,
  })
  // Restore run evidence into the store, but do not open the Agent Flow overlay.
  // Project open / session hydrate must land on Function Map (C4); overlays open
  // only via explicit user action or a newly started in-session run.
  if (hydrated.activeRunId) {
    // Dangling session pointers are healed quietly; DutyCard jumps still error.
    void restoreRunFlow(hydrated.activeRunId, {
      onMissing: 'clear',
      epoch: restoreEpoch,
    })
  }
}

function overlayState(overlay: CanvasOverlay) {
  return {
    canvasOverlay: overlay,
    browserOverlayOpen: overlay === 'browser',
    spatialCaptureOpen: overlay === 'spatial',
    agentFlowOpen: overlay === 'agent-flow',
    githubGraphOpen: overlay === 'github',
    marketplaceOpen: overlay === 'marketplace',
    diagramGraphOpen: overlay === 'diagram',
    wireframePackOpen: overlay === 'wireframe',
    reminderGraphOpen: overlay === 'reminder',
  }
}

/** Derive legacy overlay booleans from the active center tab (unified tabs). */
function bridgeFlagsForCenterTab(tab: CenterTab) {
  return {
    // Floating canvas overlays are retired for these surfaces; keep the field
    // at `none` so leftover overlay chrome / sidebar collapse does not fire.
    canvasOverlay: 'none' as CanvasOverlay,
    browserOverlayOpen: tab === 'browser',
    spatialCaptureOpen: tab === 'spatial-captures',
    agentFlowOpen: tab === 'agent-flow',
    githubGraphOpen: tab === 'github-graph',
    marketplaceOpen: tab === 'marketplace',
    diagramGraphOpen: tab === 'diagram-graph',
    wireframePackOpen: false,
    reminderGraphOpen: tab === 'reminder-graph',
    ...graphTabVisibility(tab, 'none'),
  }
}

function openOrCloseCenterTab(tab: CenterTab, open: boolean) {
  const wb = useWorkbenchStore.getState()
  if (open) wb.openCenterTab(tab)
  else wb.closeCenterTab(tab)
}

function toggleCenterTab(tab: CenterTab) {
  const wb = useWorkbenchStore.getState()
  if (wb.centerTab === tab) wb.closeCenterTab(tab)
  else wb.openCenterTab(tab)
}

/**
 * Close workbench Settings when another canvas overlay takes the slot.
 * Must not run inside `overlayState` — that helper is also used while
 * initializing this store, and calling workbenchStore then hits a circular
 * import (blank renderer).
 */
function closeSettingsUnlessOverlay(overlay: CanvasOverlay) {
  if (overlay === 'settings') return
  const wb = useWorkbenchStore.getState()
  if (!wb.settingsOpen) return
  useWorkbenchStore.setState({ settingsOpen: false, settingsFocusView: null })
}

function leftPanelApiForOverlayFocus() {
  return {
    getLeftPanelOpen: () => useWorkbenchStore.getState().leftPanelOpen,
    setLeftPanelOpen: (open: boolean) => {
      const wb = useWorkbenchStore.getState()
      if (wb.leftPanelOpen === open) return
      // Bypass setLeftPanelOpen so programmatic collapse/restore does not
      // rewrite the overlay sidebar snapshot as a user override.
      useWorkbenchStore.setState({ leftPanelOpen: open })
      if (open && typeof window !== 'undefined') {
        useWorkbenchStore.getState().reclampPanelLayout()
      }
    },
  }
}

function setCanvasOverlayState(
  set: (partial: ReturnType<typeof overlayState> | Record<string, unknown>) => void,
  overlay: CanvasOverlay,
  extra?: Record<string, unknown>,
) {
  // Action methods only — store is already created when this runs.
  const previous = useChatSessionStore.getState().canvasOverlay
  set(extra ? { ...overlayState(overlay), ...extra } : overlayState(overlay))
  closeSettingsUnlessOverlay(overlay)
  syncLeftPanelWithOverlayTransition(previous, overlay, leftPanelApiForOverlayFocus())
  // Organization / Sessions stay mounted in the center tab and hide while a
  // floating overlay (including Browser) covers them.
  const centerTab = useWorkbenchStore.getState().centerTab
  set(graphTabVisibility(centerTab, overlay))
}

export const useChatSessionStore = create<ChatSessionStore>((set, get) => ({
  heads: [],
  pinnedIds: [],
  activeSessionId: null,
  historyOpen: false,
  ...overlayState('none'),
  sessionGraphOpen: false,
  loopGraphOpen: false,
  organizationOpen: false,
  githubGraphRefreshNonce: 0,
  githubGraphFocusBranch: null,
  githubGraphFocusPrNumber: null,
  agentFlowDismissedRunId: null,
  inheritedDigest: null,
  loading: false,
  pendingRevealMessageId: null,
  pendingRevealNonce: 0,
  pendingRevealMotion: 'direct' as const,
  pendingRevealConfirmTarget: null,
  pendingRevealConfirmNonce: 0,
  pendingSessionForkPlacement: null,

  clear: () => {
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    scheduledPersistSessionId = null
    if (titleSummarizeTimer) {
      clearTimeout(titleSummarizeTimer)
      titleSummarizeTimer = null
    }
    deletedSessionIds.clear()
    clearPersistedCanvasOverlay()
    // Project wipe — drop sidebar snapshot; do not resurrect the prior rail.
    clearLeftPanelOverlaySnapshot()
    setCanvasOverlayState(set, 'none', {
      heads: [],
      pinnedIds: [],
      activeSessionId: null,
      historyOpen: false,
      inheritedDigest: null,
      // Workspace open always hydrates next. Keep Chat from treating the gap as an empty session.
      loading: true,
      pendingRevealMessageId: null,
      pendingRevealNonce: 0,
      pendingRevealMotion: 'direct',
      pendingRevealConfirmTarget: null,
      pendingRevealConfirmNonce: 0,
      pendingSessionForkPlacement: null,
    })
  },

  clearPendingRevealMessage: () =>
    set({ pendingRevealMessageId: null, pendingRevealMotion: 'direct' }),

  clearPendingRevealConfirmTarget: () => set({ pendingRevealConfirmTarget: null }),

  clearPendingSessionForkPlacement: () => set({ pendingSessionForkPlacement: null }),

  openSessionAtMessage: async (sessionId, messageId) => {
    const trimmed = messageId?.trim() ? messageId.trim() : null
    const sameSession = get().activeSessionId === sessionId
    // Same session: stay on this session — only scroll (Conversation Nav style).
    // Cross session: switch once to the target, then sweep to the turn.
    // Never create an intermediate untitled session on the way.
    const motion = trimmed && !sameSession ? 'sweep' : 'direct'
    const jumpEpoch = ++sessionJumpEpoch
    // Beat a concurrent blank-canvas createSession even when same-session
    // switchSession early-returns without bumping nav.
    bumpSessionNavEpoch()
    // Set before switch so ChatPanel suppresses auto-scroll-to-bottom while loading.
    set((state) => ({
      pendingRevealMessageId: trimmed,
      pendingRevealNonce: state.pendingRevealNonce + 1,
      pendingRevealMotion: motion,
      pendingRevealConfirmTarget: null,
    }))
    useWorkbenchStore.setState({ rightPanelTab: 'chat', rightPanelOpen: true })
    await get().switchSession(sessionId)
    // A newer strip jump superseded this one — do not re-arm a stale reveal.
    if (jumpEpoch !== sessionJumpEpoch) return
    // Bump again after the target transcript is applied so ChatPanel re-runs
    // reveal against the loaded messages (cross-session jumps).
    if (trimmed) {
      set((state) => ({
        pendingRevealMessageId: trimmed,
        pendingRevealNonce: state.pendingRevealNonce + 1,
        pendingRevealMotion: motion,
      }))
    }
  },

  openSessionAtPendingConfirmation: async (sessionId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return false

    const sameSession = get().activeSessionId === sessionId
    let target: PendingConfirmTarget | null = null

    if (sameSession) {
      const wb = useWorkbenchStore.getState()
      target = earliestPendingConfirmation({
        pendingIntent: wb.pendingIntent,
        pendingRefinement: wb.pendingRefinement,
        refinementConfirmed: wb.refinementConfirmed,
        pendingPlan: wb.pendingPlan,
        planConfirmed: wb.planConfirmed,
        flowStatus: wb.flowStatus,
        runDecisions: wb.runDecisions,
        diffReviewPending: selectPendingChangesDrawerVisible(wb),
      })
      if (!target && wb.activeRunId) {
        await wb.loadRunDecisions(wb.activeRunId)
        const refreshed = useWorkbenchStore.getState()
        target = earliestPendingConfirmation({
          pendingIntent: refreshed.pendingIntent,
          pendingRefinement: refreshed.pendingRefinement,
          refinementConfirmed: refreshed.refinementConfirmed,
          pendingPlan: refreshed.pendingPlan,
          planConfirmed: refreshed.planConfirmed,
          flowStatus: refreshed.flowStatus,
          runDecisions: refreshed.runDecisions,
          diffReviewPending: selectPendingChangesDrawerVisible(refreshed),
        })
      }
    } else {
      const record = await client.getChatSession(project.projectId, sessionId)
      if (!record) return false
      const rootRunId = record.snapshot?.activeRunId ?? null
      const decisions = rootRunId
        ? await client.listRunDecisions(project.projectId, rootRunId).catch(() => [])
        : []
      target = earliestPendingConfirmation(
        pendingConfirmInputFromRecord(record, decisions),
      )
      if (!target) return false
    }

    if (!target) return false

    // Hydrate the session first, then re-check live ChatPanel gates before
    // opening the sidebar or committing a reveal target. Peek alone can be
    // stale relative to hydrate (flag-only snapshots, cleared intents).
    await get().switchSession(sessionId)

    const wb = useWorkbenchStore.getState()
    if (wb.activeRunId) {
      await wb.loadRunDecisions(wb.activeRunId)
    }
    const live = useWorkbenchStore.getState()
    const liveTarget = earliestPendingConfirmation({
      pendingIntent: live.pendingIntent,
      pendingRefinement: live.pendingRefinement,
      refinementConfirmed: live.refinementConfirmed,
      pendingPlan: live.pendingPlan,
      planConfirmed: live.planConfirmed,
      flowStatus: live.flowStatus,
      runDecisions: live.runDecisions,
      diffReviewPending: selectPendingChangesDrawerVisible(live),
    })

    if (!liveTarget) {
      set({ pendingRevealConfirmTarget: null })
      return false
    }

    if (liveTarget.kind === 'decision') {
      useWorkbenchStore.setState({ focusedDecisionId: liveTarget.id })
    }

    // Suppress message reveal so confirm focus wins; open chat with a real card.
    set((state) => ({
      pendingRevealMessageId: null,
      pendingRevealMotion: 'direct',
      pendingRevealConfirmTarget: liveTarget,
      pendingRevealConfirmNonce: state.pendingRevealConfirmNonce + 1,
    }))
    useWorkbenchStore.setState({ rightPanelTab: 'chat', rightPanelOpen: true })
    return true
  },

  setHistoryOpen: (open) => set({ historyOpen: open }),

  toggleHistory: () => set((state) => ({ historyOpen: !state.historyOpen })),

  setCanvasOverlay: (overlay) => {
    if (overlay === 'none') {
      // Floating overlays are retired; clearing is a no-op on the tab system.
      set(bridgeFlagsForCenterTab(useWorkbenchStore.getState().centerTab))
      return
    }
    const tab = centerTabFromCanvasOverlay(overlay)
    if (!tab) {
      setCanvasOverlayState(set, overlay)
      return
    }
    if (overlay === 'wireframe') {
      useWorkbenchStore.getState().openCenterTab('diagram-graph')
      void import('./diagramGraphStore').then(({ useDiagramGraphStore }) => {
        useDiagramGraphStore.getState().enterWireframeMode()
      })
      return
    }
    if (tab === 'browser' && !isDesktopApp()) return
    useWorkbenchStore.getState().openCenterTab(tab)
  },

  syncCenterTabBridges: (tab) => {
    set(bridgeFlagsForCenterTab(tab))
  },

  setSessionGraphOpen: (open) => {
    openOrCloseCenterTab('sessions', open)
  },

  toggleSessionGraph: () => {
    toggleCenterTab('sessions')
  },

  setLoopGraphOpen: (open) => {
    openOrCloseCenterTab('loops', open)
  },

  toggleLoopGraph: () => {
    toggleCenterTab('loops')
  },

  setOrganizationOpen: (open) => {
    openOrCloseCenterTab('organization', open)
  },

  toggleOrganization: () => {
    toggleCenterTab('organization')
  },

  setBrowserOverlayOpen: (open) => {
    if (open && !isDesktopApp()) return
    openOrCloseCenterTab('browser', open)
  },

  toggleBrowserOverlay: () => {
    if (!isDesktopApp()) return
    toggleCenterTab('browser')
  },

  setGithubGraphOpen: (open) => {
    openOrCloseCenterTab('github-graph', open)
  },

  toggleGithubGraph: () => {
    toggleCenterTab('github-graph')
  },

  setDiagramGraphOpen: (open) => {
    openOrCloseCenterTab('diagram-graph', open)
  },

  toggleDiagramGraph: () => {
    toggleCenterTab('diagram-graph')
  },

  setWireframePackOpen: (open) => {
    // Folded into Diagram Graph · ui-wireframe — never open a parallel overlay.
    if (open) {
      useWorkbenchStore.getState().openCenterTab('diagram-graph')
      void import('./diagramGraphStore').then(({ useDiagramGraphStore }) => {
        useDiagramGraphStore.getState().enterWireframeMode()
      })
      return
    }
    useWorkbenchStore.getState().closeCenterTab('diagram-graph')
  },

  toggleWireframePack: () => {
    const wb = useWorkbenchStore.getState()
    if (wb.centerTab === 'diagram-graph') {
      wb.closeCenterTab('diagram-graph')
      return
    }
    wb.openCenterTab('diagram-graph')
    void import('./diagramGraphStore').then(({ useDiagramGraphStore }) => {
      useDiagramGraphStore.getState().enterWireframeMode()
    })
  },

  setReminderGraphOpen: (open) => {
    openOrCloseCenterTab('reminder-graph', open)
  },

  toggleReminderGraph: () => {
    toggleCenterTab('reminder-graph')
  },

  requestGithubGraphRefresh: (focus) => {
    set((state) => ({
      githubGraphRefreshNonce: state.githubGraphRefreshNonce + 1,
      githubGraphFocusBranch:
        focus && 'branch' in focus
          ? (focus.branch ?? null)
          : state.githubGraphFocusBranch,
      githubGraphFocusPrNumber:
        focus && 'prNumber' in focus
          ? (focus.prNumber ?? null)
          : state.githubGraphFocusPrNumber,
    }))
  },

  clearGithubGraphFocus: () => {
    set({ githubGraphFocusBranch: null, githubGraphFocusPrNumber: null })
  },

  setMarketplaceOpen: (open) => {
    openOrCloseCenterTab('marketplace', open)
  },

  toggleMarketplace: () => {
    toggleCenterTab('marketplace')
  },

  setSpatialCaptureOpen: (open) => {
    openOrCloseCenterTab('spatial-captures', open)
  },

  toggleSpatialCapture: () => {
    toggleCenterTab('spatial-captures')
  },

  setAgentFlowOpen: (open) => {
    if (open) get().presentAgentFlow()
    else get().closeAgentFlow()
  },

  toggleAgentFlow: () => {
    if (useWorkbenchStore.getState().centerTab === 'agent-flow') get().closeAgentFlow()
    else get().presentAgentFlow()
  },

  presentAgentFlow: () => {
    set({ agentFlowDismissedRunId: null })
    useWorkbenchStore.getState().openCenterTab('agent-flow')
  },

  openAgentFlowForRun: (runId) => {
    const dismissed = get().agentFlowDismissedRunId
    if (runId && dismissed === runId) return
    if (!runId && dismissed === AGENT_FLOW_DISMISS_IDLE) return
    useWorkbenchStore.getState().openCenterTab('agent-flow')
    // GC-6.6: opening the associated Agent Run must bind that run into the
    // Agent Flow surface — overlay-only open leaves the idle empty page.
    if (runId) {
      const epoch = bumpRunRestoreEpoch()
      useWorkbenchStore.setState({ activeRunId: runId })
      void restoreRunFlow(runId, { onMissing: 'error', epoch })
    }
  },

  closeAgentFlow: () => {
    const workbench = useWorkbenchStore.getState()
    if (workbench.centerTab !== 'agent-flow' && !workbench.openCenterTabs.includes('agent-flow')) {
      return
    }
    // closeCenterTab applies dismiss-on-busy + bridge sync.
    workbench.closeCenterTab('agent-flow')
  },

  loadForWorkspace: async () => {
    const { client, project, locale } = useWorkbenchStore.getState()
    if (!client || !project) {
      set({ loading: false })
      return
    }

    // Drop any restore still finishing for the previous workspace/session.
    bumpRunRestoreEpoch()
    // Project open always lands on C4; overlays only after explicit user/run open.
    clearPersistedCanvasOverlay()
    clearLeftPanelOverlaySnapshot()
    setCanvasOverlayState(set, 'none', { loading: true })
    try {
      let index = await client.getChatSessionIndex(project.projectId)
      let heads = index.heads

      if (heads.length === 0 && resolveClientMode() === 'mock') {
        const fixtures = createSampleChatSessionFixtures(locale)
        for (const record of fixtures) {
          await client.upsertChatSession(project.projectId, record)
        }
        await client.setChatSessionPinned(project.projectId, samplePinnedSessionId(fixtures), true)
        index = await client.getChatSessionIndex(project.projectId)
        heads = index.heads
        const activeId = sampleActiveSessionId(fixtures)
        await client.setLastActiveChatSession(project.projectId, activeId)
        index = { ...index, lastActiveId: activeId }
      }

      if (heads.length === 0) {
        const welcomeRecord: ChatSessionRecord = {
          version: '0.2.0',
          head: {
            id: `chat_${crypto.randomUUID()}`,
            title: '',
            createdAt: new Date().toISOString(),
            lastUpdatedAt: new Date().toISOString(),
            chatMode: 'change',
            isArchived: false,
            status: 'idle',
            classification: 'misc',
            classificationSource: 'auto',
          },
          messages: buildWelcomeMessages(locale),
        }
        await client.upsertChatSession(project.projectId, welcomeRecord)
        index = await client.getChatSessionIndex(project.projectId)
        heads = index.heads
        await client.setLastActiveChatSession(project.projectId, welcomeRecord.head.id)
        index = { ...index, lastActiveId: welcomeRecord.head.id }
      }

      let activeId =
        index.lastActiveId && heads.some((head) => head.id === index.lastActiveId)
          ? index.lastActiveId
          : heads[0]?.id ?? null

      // Scope B: clear leftover empty shells (and expired deferred ones) before hydrate.
      // Do not keep a disposable empty lastActive — that scratch chat is what
      // resurfaces the specialist CTA after reopen, and prune used to skip it.
      await pruneDisposableEmptySessionsViaClient(null)
      deletedSessionIds.clear()
      index = await client.getChatSessionIndex(project.projectId)
      heads = index.heads
      if (activeId && !heads.some((head) => head.id === activeId)) {
        activeId = heads[0]?.id ?? null
        if (activeId) {
          await client.setLastActiveChatSession(project.projectId, activeId)
        }
      }

      if (heads.length === 0) {
        const welcomeRecord: ChatSessionRecord = {
          version: '0.2.0',
          head: {
            id: `chat_${crypto.randomUUID()}`,
            title: '',
            createdAt: new Date().toISOString(),
            lastUpdatedAt: new Date().toISOString(),
            chatMode: 'change',
            isArchived: false,
            status: 'idle',
            classification: 'misc',
            classificationSource: 'auto',
          },
          messages: buildWelcomeMessages(locale),
        }
        await client.upsertChatSession(project.projectId, welcomeRecord)
        index = await client.getChatSessionIndex(project.projectId)
        heads = index.heads
        activeId = welcomeRecord.head.id
        await client.setLastActiveChatSession(project.projectId, activeId)
      }

      set({
        heads,
        pinnedIds: index.pinnedIds,
        activeSessionId: activeId,
      })

      const { useSessionWorkspaceStore } = await import('./sessionWorkspaceStore')
      await useSessionWorkspaceStore.getState().loadForProject()

      if (activeId) {
        const record = await client.getChatSession(project.projectId, activeId)
        if (record) applySessionToWorkbench(record)
      }

      // Hard guarantee: opening a project never leaves a center overlay up.
      clearPersistedCanvasOverlay()
      setCanvasOverlayState(set, 'none', { loading: false })
    } catch (error) {
      console.error('[chatSessionStore] failed to load sessions', error)
      clearPersistedCanvasOverlay()
      setCanvasOverlayState(set, 'none', { loading: false })
    }
  },

  persistActiveSession: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const { activeSessionId, heads, loading } = get()
    if (loading) return
    if (!client || !project || !activeSessionId) return
    // DEV sample sessions live only in memory — never write them to the project.
    // Session Graph sample is the exception: persist into the in-memory sandbox client.
    // Do not persist the previously open project session into that sandbox.
    if (isSessionGraphSampleActive()) {
      if (!isSampleSession(activeSessionId)) return
    } else if (isSampleSession(activeSessionId)) {
      return
    }
    if (deletedSessionIds.has(activeSessionId)) return

    // Capture id + workbench snapshot synchronously. After the first await the
    // user may have forked/switched; never write activeSessionId back from a
    // stale persist (that sent post-fork chat to the parent node).
    const sessionId = activeSessionId
    const workbench = useWorkbenchStore.getState()
    const existingHead = heads.find((head) => head.id === sessionId)
    const touchActivity = activityDirty || !existingHead
    activityDirty = false
    const record = buildChatSessionRecord(workbench, sessionId, existingHead, {
      touchActivity,
    })
    const projectId = project.projectId
    const run = (async () => {
      if (deletedSessionIds.has(sessionId)) return
      await client.upsertChatSession(projectId, record)
      if (deletedSessionIds.has(sessionId)) {
        await client.deleteChatSession(projectId, sessionId)
        return
      }

      if (get().activeSessionId === sessionId) {
        await client.setLastActiveChatSession(projectId, sessionId)
      }

      const index = await client.getChatSessionIndex(projectId)
      set({
        heads: index.heads,
        pinnedIds: index.pinnedIds,
      })
    })()
    persistInFlight.add(run)
    try {
      await run
    } finally {
      persistInFlight.delete(run)
    }
  },

  syncActiveHeadFromWorkbench: () => {
    const { activeSessionId, heads, inheritedDigest } = get()
    if (!activeSessionId) return
    const existingHead = heads.find((head) => head.id === activeSessionId)
    if (!existingHead) return
    const workbench = useWorkbenchStore.getState()
    // Optimistic head projection always floats the session for the working set.
    const draft = buildChatSessionRecord(workbench, activeSessionId, existingHead, {
      touchActivity: true,
    })
    const existingRecord: ChatSessionRecord = {
      version: '0.2.0',
      head: existingHead,
      messages: [],
      ...(inheritedDigest ? { inheritedDigest } : {}),
    }
    const merged = preserveChatSessionContext(existingRecord, {
      ...draft,
      ...(inheritedDigest ? { inheritedDigest } : {}),
    })
    const projected = withSessionGraphHeadProjection(merged)
    set({
      heads: heads.map((head) =>
        head.id === activeSessionId ? projected.head : head,
      ),
    })
  },

  schedulePersist: () => {
    if (get().loading) return
    const sessionId = get().activeSessionId
    if (!sessionId) return
    if (deletedSessionIds.has(sessionId)) return
    activityDirty = true
    // Optimistic Session Graph update before the debounced disk write.
    get().syncActiveHeadFromWorkbench()
    if (persistTimer) clearTimeout(persistTimer)
    scheduledPersistSessionId = sessionId
    persistTimer = setTimeout(() => {
      persistTimer = null
      const targetId = scheduledPersistSessionId
      scheduledPersistSessionId = null
      // If the user forked/switched before the debounce fired, the leave path
      // already flushed the old session — do not write this workbench under a
      // different active id (that was sending child chat onto the parent card).
      if (!targetId || get().activeSessionId !== targetId) return
      if (deletedSessionIds.has(targetId)) return
      void get().persistActiveSession()
    }, PERSIST_DEBOUNCE_MS)
  },

  scheduleTitleSummarize: (sessionId) => {
    const targetSessionId = sessionId ?? get().activeSessionId
    if (!targetSessionId) return

    if (titleSummarizeTimer) clearTimeout(titleSummarizeTimer)
    titleSummarizeTimer = setTimeout(() => {
      titleSummarizeTimer = null
      void get().summarizeSessionTitle(targetSessionId)
    }, TITLE_SUMMARIZE_DEBOUNCE_MS)
  },

  summarizeSessionTitle: async (sessionId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return

    try {
      // Skip until a user turn exists — summarizing an empty fork was demoting
      // it to misc and removing the new node from the Session Graph.
      const existing = await client.getChatSession(project.projectId, sessionId)
      if (!existing) return
      const hasUser = existing.messages.some(
        (message) => message.role === 'user' && message.content.trim().length > 0,
      )
      if (!hasUser) return

      const updatedHead = await client.summarizeChatSessionTitle(project.projectId, sessionId)
      if (!updatedHead) return

      set((state) => ({
        heads: state.heads.map((item) =>
          item.id === sessionId ? updatedHead : item,
        ),
      }))
    } catch (error) {
      console.error('[chatSessionStore] failed to summarize session title', error)
    }
  },

  switchSession: async (sessionId) => {
    if (sessionId === get().activeSessionId) {
      set({ historyOpen: false })
      return
    }

    bumpSessionNavEpoch()

    // Drop queued debounced persist so it cannot run mid-switch against a
    // mixed activeSessionId / workbench pairing.
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    scheduledPersistSessionId = null

    const leavingId = get().activeSessionId
    await get().persistActiveSession()

    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return

    const sampleRecord = getSampleSession(sessionId)
    const record = sampleRecord ?? (await client.getChatSession(project.projectId, sessionId))
    if (!record) return

    // Flip active id before hydrating workbench so concurrent
    // schedulePersist / sendPrompt never target the parent with child state.
    set({ activeSessionId: sessionId, historyOpen: false })
    applySessionToWorkbench(record)
    if (!sampleRecord) await client.setLastActiveChatSession(project.projectId, sessionId)

    let index = await client.getChatSessionIndex(project.projectId)
    set({
      heads: index.heads,
      pinnedIds: index.pinnedIds,
    })

    if (leavingId && leavingId !== sessionId && !isSampleSession(leavingId)) {
      const deleted = await tryDeleteDisposableEmptySession(
        leavingId,
        index.heads,
        index.pinnedIds,
      )
      if (deleted) {
        index = await client.getChatSessionIndex(project.projectId)
        set({ heads: index.heads, pinnedIds: index.pinnedIds })
      }
    }
  },

  createSession: async (options = {}) => {
    const {
      seedWelcome = true,
      chatMode = 'ask',
      draftInput = '',
      activate = true,
      title = '',
    } = options

    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    scheduledPersistSessionId = null

    const navEpochAtStart = sessionNavEpoch
    const leavingId = get().activeSessionId
    await get().persistActiveSession()

    const { client, project, locale } = useWorkbenchStore.getState()
    if (!client || !project) return ''

    const now = new Date().toISOString()
    const sessionId = `chat_${crypto.randomUUID()}`
    const record: ChatSessionRecord = {
      version: '0.2.0',
      head: {
        id: sessionId,
        title,
        createdAt: now,
        lastUpdatedAt: now,
        chatMode,
        isArchived: false,
        status: 'idle',
        classification: 'misc',
        classificationSource: 'auto',
      },
      messages: seedWelcome ? buildWelcomeMessages(locale) : [],
      draftComposer: emptyComposerDraft(draftInput),
    }

    await client.upsertChatSession(project.projectId, record)

    let index = await client.getChatSessionIndex(project.projectId)
    // Graph strip jump (or another switch) landed while we were creating —
    // keep Chat on the navigated session; dispose this never-shown empty shell.
    if (activate && navEpochAtStart !== sessionNavEpoch) {
      set({
        heads: index.heads,
        pinnedIds: index.pinnedIds,
        historyOpen: false,
      })
      const deleted = await tryDeleteDisposableEmptySession(
        sessionId,
        index.heads,
        index.pinnedIds,
      )
      if (deleted) {
        index = await client.getChatSessionIndex(project.projectId)
        set({ heads: index.heads, pinnedIds: index.pinnedIds })
      }
      return sessionId
    }

    if (activate) {
      // Activate before hydrate — same race window as switchSession.
      set({
        heads: index.heads,
        pinnedIds: index.pinnedIds,
        activeSessionId: sessionId,
        historyOpen: false,
      })
      applySessionToWorkbench(record)
      await client.setLastActiveChatSession(project.projectId, sessionId)

      if (leavingId && leavingId !== sessionId) {
        const deleted = await tryDeleteDisposableEmptySession(
          leavingId,
          index.heads,
          index.pinnedIds,
        )
        if (deleted) {
          index = await client.getChatSessionIndex(project.projectId)
          set({ heads: index.heads, pinnedIds: index.pinnedIds })
        }
      }
    } else {
      set({
        heads: index.heads,
        pinnedIds: index.pinnedIds,
        historyOpen: false,
      })
    }

    return sessionId
  },

  setPinned: async (sessionId, pinned) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    const index = await client.setChatSessionPinned(project.projectId, sessionId, pinned)
    set({ heads: index.heads, pinnedIds: index.pinnedIds })
  },

  setArchived: async (sessionId, archived) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return

    const wasActive = get().activeSessionId === sessionId
    await client.setChatSessionArchived(project.projectId, sessionId, archived)
    const index = await client.getChatSessionIndex(project.projectId)

    if (wasActive && archived) {
      const nextId = index.heads.find((head) => !head.isArchived)?.id
      if (nextId) {
        await get().switchSession(nextId)
        return
      }
    }

    set({ heads: index.heads, pinnedIds: index.pinnedIds })
  },

  renameSession: async (sessionId, title) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    await client.renameChatSession(project.projectId, sessionId, title)
    const index = await client.getChatSessionIndex(project.projectId)
    set({ heads: index.heads })
  },

  deleteSession: async (sessionId) => {
    const { client, project, locale, pushToast } = useWorkbenchStore.getState()
    if (!client || !project) return false

    // Drop a queued write for this id, then wait out an in-flight upsert so
    // persist cannot recreate the session after the graph delete returns.
    cancelPendingPersistFor(sessionId)
    deletedSessionIds.add(sessionId)
    await waitForPersistInFlight()

    const deleted = await client.deleteChatSession(project.projectId, sessionId)
    if (!deleted) {
      const stillThere = await client.getChatSession(project.projectId, sessionId)
      if (stillThere) {
        deletedSessionIds.delete(sessionId)
        pushToast({
          type: 'warning',
          message: getStoreMessage(locale, 'chat.sessionGraph.deleteBlocked'),
        })
        return false
      }
    }

    const wasActive = get().activeSessionId === sessionId
    const index = await client.getChatSessionIndex(project.projectId)
    set({ heads: index.heads, pinnedIds: index.pinnedIds })

    if (wasActive) {
      const nextId = index.heads.find((head) => !head.isArchived)?.id ?? index.heads[0]?.id
      if (nextId) {
        set({ activeSessionId: nextId })
        const record = await client.getChatSession(project.projectId, nextId)
        if (record) applySessionToWorkbench(record)
        await client.setLastActiveChatSession(project.projectId, nextId)
      } else {
        await get().createSession({ seedWelcome: true })
      }
    }
    return true
  },

  forkSession: async (parentSessionId, forkMessageId, layout) => {
    // Concurrent forks race on switchSession + canvas placement; keep one at a time.
    if (forkSessionInFlight) return null
    forkSessionInFlight = true
    try {
      const { client, project } = useWorkbenchStore.getState()
      if (!client || !project) return null
      if (persistTimer) {
        clearTimeout(persistTimer)
        persistTimer = null
      }
      scheduledPersistSessionId = null
      if (titleSummarizeTimer) {
        clearTimeout(titleSummarizeTimer)
        titleSummarizeTimer = null
      }
      // Flush the parent, then fork. API returns the child immediately (LLM
      // digest upgrade is background) so we can activate before any new chat.
      await get().persistActiveSession()
      let child = await client.forkChatSession(
        project.projectId,
        parentSessionId,
        forkMessageId ?? '',
      )
      if (!child) return null
      const forkLayout = layout?.forkLayout ?? 'below'
      const nextHead = {
        ...child.head,
        forkLayout,
        ...(forkLayout === 'aside' && typeof layout?.forkAnchorOffsetY === 'number'
          ? { forkAnchorOffsetY: layout.forkAnchorOffsetY }
          : {}),
      }
      if (forkLayout !== 'aside') {
        delete nextHead.forkAnchorOffsetY
      }
      // Always persist layout so Session Graph edges/positions see aside vs below
      // even when the API seeded the child with the default `below`.
      if (
        nextHead.forkLayout !== child.head.forkLayout ||
        nextHead.forkAnchorOffsetY !== child.head.forkAnchorOffsetY
      ) {
        const withLayout = { ...child, head: nextHead }
        const saved = await client.upsertChatSession(project.projectId, withLayout)
        child = saved ?? withLayout
      }
      const index = await client.getChatSessionIndex(project.projectId)
      // Activate the child in the same tick the card appears. Previously we only
      // pushed heads then awaited switchSession — users could click/send while
      // activeSessionId was still the parent, so new chat landed on the father.
      set({
        heads: index.heads,
        pinnedIds: index.pinnedIds,
        activeSessionId: child.head.id,
        historyOpen: false,
        pendingSessionForkPlacement: {
          parentSessionId,
          childSessionId: child.head.id,
          placement: {
            forkLayout,
            ...(forkLayout === 'aside' && typeof layout?.forkAnchorOffsetY === 'number'
              ? { forkAnchorOffsetY: layout.forkAnchorOffsetY }
              : {}),
          },
        },
      })
      applySessionToWorkbench(child)
      await client.setLastActiveChatSession(project.projectId, child.head.id)
      return child.head.id
    } finally {
      forkSessionInFlight = false
    }
  },

  setSessionForkRelation: async (sessionId, relation) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) throw new Error('No project is open')
    await get().persistActiveSession()
    const record = await client.getChatSession(project.projectId, sessionId)
    if (!record || !record.head.parentSessionId) throw new Error('Session branch is unavailable')
    const head = { ...record.head, forkLayout: relation.forkLayout }
    if (relation.forkMessageId !== undefined) {
      head.forkDisplayMessageId = relation.forkMessageId
    }
    if (relation.forkLayout === 'aside' && typeof relation.forkAnchorOffsetY === 'number') {
      head.forkAnchorOffsetY = relation.forkAnchorOffsetY
    } else {
      delete head.forkAnchorOffsetY
    }
    const saved = await client.upsertChatSession(project.projectId, { ...record, head })
    if (!saved) throw new Error('Could not save session branch')
    const index = await client.getChatSessionIndex(project.projectId)
    set({ heads: index.heads, pinnedIds: index.pinnedIds })
  },

  setSessionClassification: async (sessionId, classification) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    await client.setChatSessionClassification(project.projectId, sessionId, classification)
    const index = await client.getChatSessionIndex(project.projectId)
    set({ heads: index.heads, pinnedIds: index.pinnedIds })
  },

  placeSessionOnGraph: async (sessionId, placement) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return null
    const record = await client.getChatSession(project.projectId, sessionId)
    if (!record) return null
    const nextHead =
      placement.mode === 'misc'
        ? demoteChatSessionToMisc(record.head)
        : placeChatSessionOnGraph(record.head, placement)
    await client.upsertChatSession(project.projectId, { ...record, head: nextHead })
    const index = await client.getChatSessionIndex(project.projectId)
    set({ heads: index.heads, pinnedIds: index.pinnedIds })
    return nextHead
  },

  extractSubtreeToGraph: async (rootSessionId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return null
    const { heads: nextHeads, newGraphId, movedIds } = extractSubtreeToNewGraph(
      get().heads,
      rootSessionId,
    )
    const byId = new Map(nextHeads.map((head) => [head.id, head]))
    for (const id of movedIds) {
      const nextHead = byId.get(id)
      if (!nextHead) continue
      const record = await client.getChatSession(project.projectId, id)
      if (!record) continue
      await client.upsertChatSession(project.projectId, { ...record, head: nextHead })
    }
    const index = await client.getChatSessionIndex(project.projectId)
    set({ heads: index.heads, pinnedIds: index.pinnedIds })
    const { useSessionWorkspaceStore } = await import('./sessionWorkspaceStore')
    await useSessionWorkspaceStore.getState().loadForProject()
    return { newGraphId, movedIds }
  },

  mergeGraphs: async (fromGraphId, toGraphId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project || fromGraphId === toGraphId) return false
    const prevHeads = get().heads
    const nextHeads = mergeSessionGraphs(prevHeads, fromGraphId, toGraphId)
    for (let i = 0; i < nextHeads.length; i += 1) {
      const nextHead = nextHeads[i]
      const prevHead = prevHeads[i]
      if (!nextHead || nextHead === prevHead) continue
      const record = await client.getChatSession(project.projectId, nextHead.id)
      if (!record) continue
      await client.upsertChatSession(project.projectId, { ...record, head: nextHead })
    }
    const index = await client.getChatSessionIndex(project.projectId)
    set({ heads: index.heads, pinnedIds: index.pinnedIds })
    const { useSessionWorkspaceStore } = await import('./sessionWorkspaceStore')
    await useSessionWorkspaceStore.getState().mergeGraphs(fromGraphId, toGraphId)
    return true
  },

  findWithAgent: async (query) => {
    const trimmed = query.trim()
    if (!trimmed) return
    set({ historyOpen: false })
    await get().createSession({ seedWelcome: false, chatMode: 'change', draftInput: trimmed })
    useWorkbenchStore.setState({ rightPanelTab: 'chat', rightPanelOpen: true })
    requestAnimationFrame(() => {
      const textarea = document.querySelector<HTMLTextAreaElement>(
        '[data-tour="chat-panel"] textarea',
      )
      textarea?.focus()
    })
  },

  resetForDemo: async () => {
    const { client, project, locale } = useWorkbenchStore.getState()
    if (!client || !project) return

    const index = await client.getChatSessionIndex(project.projectId)
    for (const head of index.heads) {
      await client.deleteChatSession(project.projectId, head.id)
    }

    const sessionId = `chat_${crypto.randomUUID()}`
    const record: ChatSessionRecord = {
      version: '0.2.0',
      head: {
        id: sessionId,
        title: '',
        createdAt: new Date().toISOString(),
        lastUpdatedAt: new Date().toISOString(),
        chatMode: 'change',
        isArchived: false,
        status: 'idle',
        classification: 'misc',
        classificationSource: 'auto',
      },
      messages: buildResetMessages(locale),
      draftComposer: emptyComposerDraft(),
    }
    await client.upsertChatSession(project.projectId, record)
    await client.setLastActiveChatSession(project.projectId, sessionId)

    const nextIndex = await client.getChatSessionIndex(project.projectId)
    set({
      heads: nextIndex.heads,
      pinnedIds: nextIndex.pinnedIds,
      activeSessionId: sessionId,
      historyOpen: false,
    })
    applySessionToWorkbench(record)
  },
}))

// DEV sample sessions: every `set({ heads })` above comes from the API client's index, which has
// never heard of them. Keep them listed while the registry holds them.
useChatSessionStore.subscribe((state) => {
  if (!hasSampleSessions()) return
  if (isSessionGraphSampleActive()) {
    const sampleHeads = sampleSessionHeads()
    const same =
      state.heads.length === sampleHeads.length &&
      sampleHeads.every((head, index) => state.heads[index]?.id === head.id)
    if (!same) {
      useChatSessionStore.setState({ heads: sampleHeads, pinnedIds: [] })
    }
    return
  }
  const missing = sampleSessionHeads().filter(
    (sample) => !state.heads.some((head) => head.id === sample.id),
  )
  if (missing.length > 0) {
    useChatSessionStore.setState({ heads: [...missing, ...state.heads] })
  }
})
