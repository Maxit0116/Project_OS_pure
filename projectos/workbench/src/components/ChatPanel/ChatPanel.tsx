import { ReminderGraphIcon, SessionForkIcon } from '../ui/customIcons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { History } from 'lucide-react'
import ActiveCustomModeIcon from './ActiveCustomModeIcon'
import { canSubmitAgentPrompt, useWorkbenchStore } from '../../state/workbenchStore'
import { useChatSessionStore } from '../../state/chatSessionStore'
import {
  selectPendingChangesDrawerUndoMode,
  selectPendingChangesDrawerVisible,
} from '../../state/pendingChangesDrawer'
import PendingChangesDrawer from '../PendingChangesDrawer/PendingChangesDrawer'
import { useI18n } from '../../i18n'
import { modelProfileLabel } from '@contracts/index'
import PromptRefinementCard from './PromptRefinementCard'
import SpecialistPanel from './SpecialistPanel'
import RoutingConfirmCard from './RoutingConfirmCard'
import RequestIntentCard from './RequestIntentCard'
import PlanReviewCard from './PlanReviewCard'
import PendingRunDecisions from './PendingRunDecisions'
import AgentPoolAcceptanceCard from './AgentPoolAcceptanceCard'
import { useAgentPoolStore } from '../AgentFlow/AgentPool/agentPoolStore'
import DebugSessionPanel from './DebugSessionPanel'
import { cycleChatMode } from './ChatModeSelector'
import ChatMessageContent from './ChatMessageContent'
import ChatMessageCopyButton from './ChatMessageCopyButton'
import InheritedSessionCard from './InheritedSessionCard'
import ProductLabCard from '../ProductLab/ProductLabCard'
import { useProductLabStore } from '../../state/productLabStore'
import AgentActivityIndicator from '../ui/AgentActivityIndicator'
import AgentActivitySummaryRow from '../AgentFlow/AgentActivitySummaryRow'
import {
  activitiesForMessage,
  buildActivityLabels,
  liveActivities,
  projectAgentActivities,
} from '../AgentFlow/projectAgentActivities'
import { VoiceInputErrorBanner } from './VoiceInputControls'
import { mergeBaseWithSpoken } from './voice/mergeTranscript'
import { useChatVoiceBackend } from './voice/useChatVoiceBackend'
import { useLocalWhisperStatus } from './voice/useLocalWhisperStatus'
import { useVoiceInput } from './voice/useVoiceInput'
import PromptComposer, { draftHasContent } from './composer/PromptComposer'
import { setComposerText } from './composer/composerTokens'
import AttachmentChips from './composer/AttachmentChips'
import {
  isSpatialPinSnapshotAttachment,
  parseSpatialPinChatContent,
} from './spatialPinChatDisplay'
import LoopAuthoringBanner from '../LoopGraph/LoopAuthoringBanner'
import DiagramRefCard from '../DiagramGraph/DiagramRefCard'
import DiagramSummaryCard from '../DiagramGraph/DiagramSummaryCard'
import { useDiagramGraphStore } from '../../state/diagramGraphStore'
import WireframePackSummaryCard from '../WireframePack/WireframePackSummaryCard'
import { useWireframePackStore } from '../../state/wireframePackStore'
import AgentDraftCard from '../AgentWorkforce/AgentDraftCard'
import { shouldSuggestPlanMode } from './suggestPlanMode'
import { isDebugFixPending } from '../../state/debugFixPending'
import Button from '../ui/Button'
import ConversationNavRail from './ConversationNavRail'
import {
  collectUserTurns,
  flashTurnHighlight,
  findTurnElement,
  NAV_FLASH_MS,
  prefersReducedMotion,
  scrollTurnIntoView,
  sweepScrollTurnIntoView,
} from './conversationNavTurns'
import FirstPrinciplesConflictCard from './FirstPrinciples/FirstPrinciplesConflictCard'
import FirstPrinciplesLayerCard from './FirstPrinciples/FirstPrinciplesLayerCard'
import ScopeRoundCard from './FirstPrinciples/ScopeRoundCard'
import ThesisHandoffBar from './FirstPrinciples/ThesisHandoffBar'
import ThesisReviewCard from './FirstPrinciples/ThesisReviewCard'
import SessionRoutePreview from './SessionRoutePreview'
import { useSessionRouteStore } from '../../state/sessionRouteStore'
import { resolveSessionForkPlacementFromMessages } from '../SessionGraph/sessionForkLayout'
import { findPendingConfirmElement } from '../../state/sessionPendingConfirmation'
import styles from './ChatPanel.module.css'

export default function ChatPanel() {
  const messages = useWorkbenchStore((s) => s.messages)
  const inheritedDigest = useChatSessionStore((s) => s.inheritedDigest)
  const sessionsLoading = useChatSessionStore((s) => s.loading)
  const activeSessionId = useChatSessionStore((s) => s.activeSessionId)
  const pendingRevealMessageId = useChatSessionStore((s) => s.pendingRevealMessageId)
  const pendingRevealNonce = useChatSessionStore((s) => s.pendingRevealNonce)
  const pendingRevealMotion = useChatSessionStore((s) => s.pendingRevealMotion)
  const pendingRevealConfirmTarget = useChatSessionStore((s) => s.pendingRevealConfirmTarget)
  const pendingRevealConfirmNonce = useChatSessionStore((s) => s.pendingRevealConfirmNonce)
  const clearPendingRevealMessage = useChatSessionStore((s) => s.clearPendingRevealMessage)
  const clearPendingRevealConfirmTarget = useChatSessionStore(
    (s) => s.clearPendingRevealConfirmTarget,
  )
  const forkSession = useChatSessionStore((s) => s.forkSession)
  const routeEnabled = useSessionRouteStore((s) => s.preferences.enabled)
  const routeMatching = useSessionRouteStore((s) => s.matching)
  const routePreview = useSessionRouteStore((s) => s.preview)
  const routeFromDraft = useSessionRouteStore((s) => s.routeFromDraft)
  const composerDraft = useWorkbenchStore((s) => s.composerDraft)
  const setComposerDraft = useWorkbenchStore((s) => s.setComposerDraft)
  const setChatInput = useWorkbenchStore((s) => s.setChatInput)
  const sendPrompt = useWorkbenchStore((s) => s.sendPrompt)
  const queuedPrompts = useWorkbenchStore((s) => s.queuedPrompts)
  const removeQueuedPrompt = useWorkbenchStore((s) => s.removeQueuedPrompt)
  const clearQueuedPrompts = useWorkbenchStore((s) => s.clearQueuedPrompts)
  const pendingRefinement = useWorkbenchStore((s) => s.pendingRefinement)
  const pendingIntent = useWorkbenchStore((s) => s.pendingIntent)
  const settings = useWorkbenchStore((s) => s.settings)
  const executorOptions = useWorkbenchStore((s) => s.executorOptions)
  const approveRequestIntent = useWorkbenchStore((s) => s.approveRequestIntent)
  const reviseRequestIntent = useWorkbenchStore((s) => s.reviseRequestIntent)
  const pendingPlan = useWorkbenchStore((s) => s.pendingPlan)
  const pendingRoutingConfirm = useWorkbenchStore((s) => s.pendingRoutingConfirm)
  const activeChatSessionId = useChatSessionStore((s) => s.activeSessionId)
  const labChatSessionId = useProductLabStore((s) => {
    const id = s.document.activeSessionId
    if (!id) return null
    const session = s.document.sessions.find((entry) => entry.id === id)
    if (!session || session.status === 'ended') return null
    return session.chatSessionId ?? null
  })
  // Lab Card belongs only to the dedicated Lab chat session.
  const showLabCard = Boolean(
    labChatSessionId && labChatSessionId === activeChatSessionId,
  )
  const pendingDiagramSummary = useDiagramGraphStore((s) => s.pendingSummary)
  const pendingWireframeSummary = useWireframePackStore((s) => s.pendingSummary)
  const reviewingPoolTask = useAgentPoolStore((s) => s.reviewingTaskSnapshot)
  const runDecisions = useWorkbenchStore((s) => s.runDecisions)
  const focusedDecisionId = useWorkbenchStore((s) => s.focusedDecisionId)
  const decisionResolvingIds = useWorkbenchStore((s) => s.decisionResolvingIds)
  const restoredPendingDecisionIds = useWorkbenchStore((s) => s.restoredPendingDecisionIds)
  const resolveRunDecision = useWorkbenchStore((s) => s.resolveRunDecision)
  const focusRestoredPendingDecision = useWorkbenchStore((s) => s.focusRestoredPendingDecision)
  const planConfirmed = useWorkbenchStore((s) => s.planConfirmed)
  const debugSession = useWorkbenchStore((s) => s.debugSession)
  const refinementConfirmed = useWorkbenchStore((s) => s.refinementConfirmed)
  const confirmRefinement = useWorkbenchStore((s) => s.confirmRefinement)
  const confirmPlanBuild = useWorkbenchStore((s) => s.confirmPlanBuild)
  const submitPlanClarification = useWorkbenchStore((s) => s.submitPlanClarification)
  const revisePlan = useWorkbenchStore((s) => s.revisePlan)
  const savePlanEdits = useWorkbenchStore((s) => s.savePlanEdits)
  const savePlanToWorkspace = useWorkbenchStore((s) => s.savePlanToWorkspace)
  const returnToPlan = useWorkbenchStore((s) => s.returnToPlan)
  const lastBuiltPlan = useWorkbenchStore((s) => s.lastBuiltPlan)
  const activeCustomModeSkillId = useWorkbenchStore((s) => s.activeCustomModeSkillId)
  const setActiveCustomModeSkillId = useWorkbenchStore((s) => s.setActiveCustomModeSkillId)
  const exitCustomMode = useWorkbenchStore((s) => s.exitCustomMode)
  const createAgentComposerActive = useWorkbenchStore((s) => s.createAgentComposerActive)
  const pendingWorkforceDraft = useWorkbenchStore((s) => s.pendingWorkforceDraft)
  const updatePendingWorkforceDraft = useWorkbenchStore((s) => s.updatePendingWorkforceDraft)
  const confirmWorkforceDraft = useWorkbenchStore((s) => s.confirmWorkforceDraft)
  const dismissWorkforceDraft = useWorkbenchStore((s) => s.dismissWorkforceDraft)
  const cancelCreateAgentComposer = useWorkbenchStore((s) => s.cancelCreateAgentComposer)
  const [workforceDraftBusy, setWorkforceDraftBusy] = useState(false)
  const loadPlanFromWorkspace = useWorkbenchStore((s) => s.loadPlanFromWorkspace)
  const listWorkspacePlans = useWorkbenchStore((s) => s.listWorkspacePlans)
  const restoreConversationCheckpoint = useWorkbenchStore((s) => s.restoreConversationCheckpoint)
  const client = useWorkbenchStore((s) => s.client)
  const project = useWorkbenchStore((s) => s.project)
  const globalAgentActive = useWorkbenchStore((s) => s.globalAgentActive)
  const [suggestPlanDismissed, setSuggestPlanDismissed] = useState(false)
  const [customModeMeta, setCustomModeMeta] = useState<{
    name: string
    icon?: string
    color?: string
  } | null>(null)
  const [planSavingEdits, setPlanSavingEdits] = useState(false)
  const [workspacePlans, setWorkspacePlans] = useState<
    Array<{ id: string; objective: string; updatedAt?: string }>
  >([])
  const submitDebugRepro = useWorkbenchStore((s) => s.submitDebugRepro)
  const confirmDebugFix = useWorkbenchStore((s) => s.confirmDebugFix)
  const markDebugFixed = useWorkbenchStore((s) => s.markDebugFixed)
  const confirmBugAlignment = useWorkbenchStore((s) => s.confirmBugAlignment)
  const markBugFixed = useWorkbenchStore((s) => s.markBugFixed)
  const reviseRefinement = useWorkbenchStore((s) => s.reviseRefinement)
  const refineLoading = useWorkbenchStore((s) => s.refineLoading)
  const flowStatus = useWorkbenchStore((s) => s.flowStatus)
  const flowActions = useWorkbenchStore((s) => s.flowActions)
  const flowTransientTraces = useWorkbenchStore((s) => s.flowTransientTraces)
  const activeRunId = useWorkbenchStore((s) => s.activeRunId)
  const latestAskTrace = useWorkbenchStore((s) => s.latestAskTrace)
  const agentFlowSubject = useWorkbenchStore((s) => s.agentFlowSubject)
  const latestPlanTrace = useWorkbenchStore((s) => s.latestPlanTrace)
  const chatMode = useWorkbenchStore((s) => s.chatMode)
  const askSubMode = useWorkbenchStore((s) => s.askSubMode)
  const pendingFirstPrinciples = useWorkbenchStore((s) => s.pendingFirstPrinciples)
  const firstPrinciplesBusy = useWorkbenchStore((s) => s.firstPrinciplesBusy)
  // First DeepTalk turn is being generated (no layer card yet).
  const firstPrinciplesStarting = firstPrinciplesBusy && !pendingFirstPrinciples && chatMode === 'deeptalk'
  const answerFirstPrinciplesQuestion = useWorkbenchStore((s) => s.answerFirstPrinciplesQuestion)
  const answerFirstPrinciplesScopeRound = useWorkbenchStore((s) => s.answerFirstPrinciplesScopeRound)
  const confirmFirstPrinciplesThesis = useWorkbenchStore((s) => s.confirmFirstPrinciplesThesis)
  const resolveFirstPrinciplesConflict = useWorkbenchStore((s) => s.resolveFirstPrinciplesConflict)
  const pivotFirstPrinciples = useWorkbenchStore((s) => s.pivotFirstPrinciples)
  const handoffFirstPrinciples = useWorkbenchStore((s) => s.handoffFirstPrinciples)
  const selectedNodeId = useWorkbenchStore((s) => s.selectedNodeId)
  const selectedFilePath = useWorkbenchStore((s) => s.selectedFilePath)
  const setChatMode = useWorkbenchStore((s) => s.setChatMode)
  const stopAgentRun = useWorkbenchStore((s) => s.stopAgentRun)
  const canSubmit = useWorkbenchStore(canSubmitAgentPrompt)
  const agentStopVisible = flowStatus === 'running' || refineLoading
  const locale = useWorkbenchStore((s) => s.locale)
  const diffFileStats = useWorkbenchStore((s) => s.diffFileStats)
  const pendingChangesDrawerExpanded = useWorkbenchStore((s) => s.pendingChangesDrawerExpanded)
  const setPendingChangesDrawerExpanded = useWorkbenchStore((s) => s.setPendingChangesDrawerExpanded)
  const navigateToDiffReviewFile = useWorkbenchStore((s) => s.navigateToDiffReviewFile)
  const undoAllPendingChanges = useWorkbenchStore((s) => s.undoAllPendingChanges)
  const undoLoading = useWorkbenchStore((s) => s.undoLoading)
  const pendingChangesDrawerVisible = useWorkbenchStore(selectPendingChangesDrawerVisible)
  const pendingChangesUndoMode = useWorkbenchStore(selectPendingChangesDrawerUndoMode)
  const { ts } = useI18n()
  const debugFixPending = isDebugFixPending(debugSession?.phase, flowStatus)
  // Cleaning up before the fix is applied strands it (it was prepared against the instrumented
  // file), so ask first; never refuse, or a person who does not want the fix keeps the probes.
  const requestDebugCleanup = () => {
    if (debugFixPending && !window.confirm(ts('debug.cleanupFixPendingConfirm'))) return
    void markDebugFixed()
  }
  const agentActivities = useMemo(() => projectAgentActivities({
    messages,
    latestAskTrace,
    latestPlanTrace,
    activeRunId,
    flowActions,
      flowTransientTraces,
      chatMode,
      flowSubject: agentFlowSubject,
      debugExploration: debugSession?.explorationTrace ?? null,
      ...(pendingPlan?.diagramRefs ? { planDiagramRefs: pendingPlan.diagramRefs } : {}),
      ...(debugSession?.diagramRefs ? { debugDiagramRefs: debugSession.diagramRefs } : {}),
    }, buildActivityLabels(ts)), [
    messages,
    latestAskTrace,
    latestPlanTrace,
    agentFlowSubject,
    activeRunId,
    flowActions,
    flowTransientTraces,
    chatMode,
    debugSession,
    pendingPlan,
    ts,
  ])
  const openActivity = (id: string) => {
    useWorkbenchStore.getState().setSelectedActivityId(id)
    useChatSessionStore.getState().presentAgentFlow()
  }
  const unanchoredActivities = liveActivities(agentActivities)
  // Diagram activities render as DiagramRefCards on the plan / debug card instead of as rows.
  const planActivityRows = unanchoredActivities.filter(
    (activity) => activity.mode === 'plan' && activity.kind !== 'diagram',
  )
  const debugActivityRows = unanchoredActivities.filter(
    (activity) => activity.mode === 'debug' && activity.kind !== 'diagram',
  )
  const runActivityRows = unanchoredActivities.filter(
    (activity) =>
      activity.mode !== 'plan' && activity.mode !== 'debug' && activity.kind !== 'diagram',
  )
  const panelRef = useRef<HTMLDivElement>(null)
  const messagesRef = useRef<HTMLDivElement>(null)
  const baseInputRef = useRef('')
  const voiceUpdatingRef = useRef(false)
  /** Avoid auto-scroll-to-bottom undoing a just-completed message reveal. */
  const pendingRevealRef = useRef<string | null>(pendingRevealMessageId)
  pendingRevealRef.current = pendingRevealMessageId
  const pendingConfirmRevealRef = useRef(pendingRevealConfirmTarget)
  pendingConfirmRevealRef.current = pendingRevealConfirmTarget
  const suppressBottomScrollUntilRef = useRef(0)
  const voiceBackend = useChatVoiceBackend(locale)
  const navTurns = useMemo(
    () => collectUserTurns(messages, agentActivities),
    [messages, agentActivities],
  )

  const chatModeNavLabel = useMemo(() => {
    switch (chatMode) {
      case 'deeptalk':
        return ts('chat.deeptalkMode')
      case 'change':
        return ts('chat.changeMode')
      case 'debug':
        return ts('chat.debugMode')
      case 'ask':
        return ts('chat.askMode')
      case 'plan':
        return ts('chat.planMode')
      case 'anchored':
        return ts('chat.anchoredMode')
      default:
        return undefined
    }
  }, [chatMode, ts])

  const applyVoiceText = (spoken: string, commit = false) => {
    const merged = mergeBaseWithSpoken(baseInputRef.current, spoken)
    if (commit) baseInputRef.current = merged
    voiceUpdatingRef.current = true
    setChatInput(merged)
    requestAnimationFrame(() => {
      voiceUpdatingRef.current = false
    })
    return merged
  }

  const voice = useVoiceInput({
    language: voiceBackend.language,
    submitKeywords: voiceBackend.submitKeywords,
    engine: voiceBackend.engine,
    transcribeBlob: voiceBackend.transcribeBlob,
    disabled: refineLoading,
    onPartial: applyVoiceText,
    onFinal: (spoken) => {
      applyVoiceText(spoken, true)
    },
    onSubmitKeyword: (spoken) => {
      const merged = applyVoiceText(spoken, true)
      const state = useWorkbenchStore.getState()
      if (merged.trim() && canSubmitAgentPrompt(state)) {
        void state.sendPrompt(state.composerDraft)
      }
    },
  })

  const {
    cancel: cancelVoice,
    isRecording,
    isTranscribing,
    stop: stopVoice,
    toggle: toggleVoice,
    dismissError,
    isSupported,
    state: voiceState,
  } = voice
  const whisperStatus = useLocalWhisperStatus()

  const voiceLabels = {
    start: ts('chat.voice.start'),
    stop: ts('chat.voice.stop'),
    recording: ts('chat.voice.recording'),
    notSupported: ts('chat.voice.notSupported'),
    permissionDenied: ts('chat.voice.permissionDenied'),
    serviceUnavailable: ts('chat.voice.serviceUnavailable'),
    transcriptionFailed: ts('chat.voice.transcriptionFailed'),
    missingApiKey: ts('chat.voice.missingApiKey'),
    missingModelProfile: ts('chat.voice.missingModelProfile'),
    unsupportedModel: ts('chat.voice.unsupportedModel'),
    modelDownloadFailed: ts('chat.voice.modelDownloadFailed'),
    modelLoadFailed: ts('chat.voice.modelLoadFailed'),
    noSpeech: ts('chat.voice.noSpeech'),
    unknown: ts('chat.voice.unknown'),
  }

  const voiceBusyLabel =
    whisperStatus.phase === 'loading'
      ? `${ts('chat.voice.loadingModel')} ${Math.round(whisperStatus.progress * 100)}%`
      : ts('chat.voice.transcribing')

  useEffect(() => {
    const el = messagesRef.current
    if (!el) return
    // Read pending via ref so clearing a successful reveal does not re-trigger
    // this effect and jump to the latest reply.
    if (pendingRevealRef.current) return
    if (pendingConfirmRevealRef.current) return
    if (performance.now() < suppressBottomScrollUntilRef.current) return
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [messages, pendingRefinement, pendingIntent, pendingPlan, debugSession, refineLoading, firstPrinciplesStarting])

  useEffect(() => {
    if (!pendingRevealMessageId) return
    const el = messagesRef.current
    if (!el) return
    const messageId = pendingRevealMessageId
    const motion = pendingRevealMotion
    let cancelled = false
    let settled = false
    let frame = 0
    const startedAt = performance.now()
    // Session Graph → Chat can wait on switchSession + overlay close layout.
    const deadlineMs = 4000

    const finish = (found: boolean) => {
      if (cancelled || settled) return
      settled = true
      if (found) {
        // Cover smooth travel (and sweep origin) so auto-scroll-to-bottom cannot win.
        suppressBottomScrollUntilRef.current =
          performance.now() + (motion === 'sweep' ? 2000 : 1200)
        flashTurnHighlight(el, messageId, styles.navFlash)
      }
      clearPendingRevealMessage()
    }

    const tick = () => {
      if (cancelled) return
      if (!findTurnElement(el, messageId)) {
        if (performance.now() - startedAt > deadlineMs) {
          finish(false)
          return
        }
        frame = window.requestAnimationFrame(tick)
        return
      }
      // Same session: from current position (Conversation Nav style).
      // Cross session: nearer end → smooth travel to the turn.
      const scrolled =
        motion === 'sweep'
          ? sweepScrollTurnIntoView(el, messageId)
          : scrollTurnIntoView(el, messageId)
      if (scrolled) {
        finish(true)
        return
      }
      if (performance.now() - startedAt > deadlineMs) {
        finish(false)
        return
      }
      frame = window.requestAnimationFrame(tick)
    }

    frame = window.requestAnimationFrame(tick)
    const timeout = window.setTimeout(() => finish(false), deadlineMs)
    return () => {
      cancelled = true
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timeout)
    }
  }, [
    pendingRevealMessageId,
    pendingRevealNonce,
    pendingRevealMotion,
    messages,
    clearPendingRevealMessage,
    activeSessionId,
  ])

  useEffect(() => {
    if (!pendingRevealConfirmTarget) return
    const root = panelRef.current
    if (!root) return
    const target = pendingRevealConfirmTarget
    let cancelled = false
    let settled = false
    let frame = 0
    const startedAt = performance.now()
    const deadlineMs = 4000

    if (target.kind === 'diff') {
      setPendingChangesDrawerExpanded(true)
    }

    const finish = (found: boolean) => {
      if (cancelled || settled) return
      settled = true
      if (found) {
        suppressBottomScrollUntilRef.current = performance.now() + 1200
        const el = findPendingConfirmElement(root, target)
        if (el && styles.confirmFlash) {
          el.classList.add(styles.confirmFlash)
          window.setTimeout(() => {
            el.classList.remove(styles.confirmFlash)
          }, prefersReducedMotion() ? Math.min(NAV_FLASH_MS, 200) : NAV_FLASH_MS)
        }
      }
      clearPendingRevealConfirmTarget()
    }

    const tick = () => {
      if (cancelled) return
      const el = findPendingConfirmElement(root, target)
      if (!el) {
        if (performance.now() - startedAt > deadlineMs) {
          finish(false)
          return
        }
        frame = window.requestAnimationFrame(tick)
        return
      }
      el.scrollIntoView({
        block: 'center',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      })
      finish(true)
    }

    frame = window.requestAnimationFrame(tick)
    const timeout = window.setTimeout(() => finish(false), deadlineMs)
    return () => {
      cancelled = true
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timeout)
    }
  }, [
    pendingRevealConfirmTarget,
    pendingRevealConfirmNonce,
    messages,
    pendingIntent,
    pendingRefinement,
    pendingPlan,
    runDecisions,
    pendingChangesDrawerVisible,
    clearPendingRevealConfirmTarget,
    setPendingChangesDrawerExpanded,
    activeSessionId,
  ])

  useEffect(() => {
    if (!isRecording && !isTranscribing) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setComposerDraft(setComposerText(composerDraft, baseInputRef.current))
      cancelVoice()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [cancelVoice, composerDraft, isRecording, isTranscribing, setComposerDraft])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (isRecording || isTranscribing) stopVoice()
    if (createAgentComposerActive) {
      if (composerDraft.text.trim()) void sendPrompt(composerDraft)
      return
    }
    if (composerDraft.text.trim() && canSubmit) void sendPrompt(composerDraft)
  }

  const handleVoiceToggle = () => {
    if (!isRecording) {
      baseInputRef.current = composerDraft.text
      toggleVoice()
      return
    }
    stopVoice()
  }

  const handleRevise = () => {
    reviseRefinement()
  }

  const formatTime = (iso: string) =>
    new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

  useEffect(() => {
    if (!activeCustomModeSkillId || !client || !project) {
      setCustomModeMeta(null)
      return
    }
    let cancelled = false
    void client.listSkills(project.projectId).then((result) => {
      if (cancelled) return
      const skill = result.skills.find((item) => item.id === activeCustomModeSkillId)
      setCustomModeMeta({
        name: skill?.name ?? activeCustomModeSkillId,
        ...(skill?.icon ? { icon: skill.icon } : {}),
        ...(skill?.color ? { color: skill.color } : {}),
      })
    })
    return () => {
      cancelled = true
    }
  }, [activeCustomModeSkillId, client, project])

  const showGlobalAgentHint =
    !sessionsLoading &&
    (globalAgentActive || (!selectedNodeId && !selectedFilePath)) &&
    (chatMode === 'change' || chatMode === 'plan')
  const pendingIntentRuntimeId =
    pendingIntent?.executorSelection.kind === 'runtime' ? pendingIntent.executorSelection.runtimeProfileId : null
  const pendingIntentExecutorLabel = (() => {
    if (!pendingIntent) return ''
    const snapshot = pendingIntent.executorSnapshot
    if (snapshot) return snapshot.profile.displayName ?? snapshot.profile.name
    const selection = pendingIntent.executorSelection
    if (selection.kind === 'runtime') {
      return executorOptions.find((option) => option.executorId === selection.runtimeProfileId)?.label ??
        selection.runtimeProfileId
    }
    return settings?.modelProfiles.find((profile) => profile.id === selection.modelProfileId)?.name ??
      selection.modelProfileId
  })()

  return (
    <div className={styles.panel} ref={panelRef}>
      <div className={styles.messagesShell}>
        <div className={styles.messages} ref={messagesRef}>
        {sessionsLoading ? null : (
        <>
        {showGlobalAgentHint ? (
          <div className={styles.suggestPlanBanner}>{ts('context.globalAgentEmptyHint')}</div>
        ) : null}
        {inheritedDigest ? <InheritedSessionCard digest={inheritedDigest} /> : null}
        {showLabCard ? <ProductLabCard /> : null}
        <PendingRunDecisions
          decisions={runDecisions}
          resolvingIds={decisionResolvingIds}
          focusedDecisionId={focusedDecisionId}
          restoredPendingDecisionIds={restoredPendingDecisionIds}
          onFocusRestored={() => focusRestoredPendingDecision()}
          onResolve={(decision, optionId, text, status) =>
            void resolveRunDecision(decision, optionId, text, status)}
        />
        {messages.map((msg) => {
          const spatialPin = msg.role === 'user' && parseSpatialPinChatContent(msg.content)
          const attachments = spatialPin
            ? (msg.attachments ?? []).filter((item) => !isSpatialPinSnapshotAttachment(item))
            : (msg.attachments ?? [])
          const showCopy =
            chatMode === 'ask' && msg.role === 'assistant' && msg.content.trim().length > 0
          const showBranch =
            !!activeSessionId &&
            (msg.role === 'user' || msg.role === 'assistant') &&
            msg.content.trim().length > 0
          const canAnchor =
            (msg.role === 'user' || msg.role === 'assistant') && msg.content.trim().length > 0
          return (
            <div
              key={msg.id}
              className={`${styles.message} ${styles[msg.role]}`}
              {...(canAnchor ? { 'data-message-id': msg.id } : {})}
            >
              <div className={styles.messageBody}>
                {msg.role === 'user' && msg.source?.kind === 'reminder_memo' ? (
                  <button
                    type="button"
                    className={styles.sourceChip}
                    title={ts('chat.reminderGraph.memoIdea.sourceOpen')}
                    onClick={() => useChatSessionStore.getState().setReminderGraphOpen(true)}
                  >
                    <ReminderGraphIcon size={12} aria-hidden />
                    {ts('chat.reminderGraph.memoIdea.sourceChip')}
                  </button>
                ) : null}
                {msg.role === 'user' && (attachments.length || msg.invokedSkillId) ? (
                  <AttachmentChips
                    attachments={attachments}
                    invokedSkillLabel={msg.invokedSkillId}
                    onRemove={() => {
                      /* message history chips are read-only */
                    }}
                  />
                ) : null}
                <div className={styles.bubble} title={formatTime(msg.timestamp)}>
                  {activitiesForMessage(agentActivities, msg.id)
                    // Diagram activities render as the message's DiagramRefCard below the bubble.
                    .filter((activity) => activity.kind !== 'diagram')
                    .map((activity) => (
                      <AgentActivitySummaryRow
                        key={activity.id}
                        id={activity.id}
                        status={activity.status}
                        summary={activity.summary}
                        onOpen={() => openActivity(activity.id)}
                      />
                    ))}
                  <ChatMessageContent message={msg} />
                </div>
                {msg.diagramRefs?.map((diagramRef) => (
                  <DiagramRefCard key={diagramRef.refId} diagramRef={diagramRef} from="chat" />
                ))}
                {(showCopy || showBranch || msg.checkpointId) && (
                  <div className={styles.messageActions}>
                    {msg.checkpointId ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        className={styles.restoreCheckpointButton}
                        title={ts('chat.restoreCheckpoint')}
                        onClick={() => void restoreConversationCheckpoint(msg.checkpointId!)}
                      >
                        <History size={14} strokeWidth={1.75} aria-hidden />
                        <span>{ts('chat.restoreCheckpoint')}</span>
                      </Button>
                    ) : null}
                    {showBranch ? (
                      <button
                        type="button"
                        className={styles.copyButton}
                        aria-label={ts('chat.sessionGraph.branchFromHere')}
                        title={ts('chat.sessionGraph.branchFromHere')}
                        onClick={() => {
                          const placement = resolveSessionForkPlacementFromMessages(
                            messages,
                            msg.id,
                          )
                          void forkSession(activeSessionId!, msg.id, placement)
                        }}
                      >
                        <SessionForkIcon size={14} aria-hidden />
                      </button>
                    ) : null}
                    {showCopy && <ChatMessageCopyButton content={msg.content} />}
                  </div>
                )}
              </div>
            </div>
          )
        })}
        {chatMode === 'change' && pendingIntent && (
          <RequestIntentCard
            intent={pendingIntent}
            busy={refineLoading}
            executorLabel={pendingIntentExecutorLabel}
            {...(pendingIntentRuntimeId !== null
              ? {
                  validation: pendingIntent.validatorSnapshot
                    ? { kind: 'model' as const, label: modelProfileLabel(pendingIntent.validatorSnapshot.profile) }
                    : executorOptions.find((option) => option.executorId === pendingIntentRuntimeId)?.devOnly
                      ? { kind: 'devOnly' as const }
                      : { kind: 'none' as const },
                }
              : {})}
            onApprove={(answers) => void approveRequestIntent(answers)}
            onRevise={reviseRequestIntent}
          />
        )}
        {chatMode === 'change' ? <SpecialistPanel /> : null}
        {chatMode === 'change' && pendingRefinement && !pendingIntent && !refinementConfirmed && (
          <PromptRefinementCard
            refinement={pendingRefinement}
            targetFile={selectedFilePath}
            confirmed={refinementConfirmed}
            confirming={refineLoading}
            onConfirm={(payload) => void confirmRefinement(payload)}
            onRevise={handleRevise}
          />
        )}
        {pendingRoutingConfirm ? <RoutingConfirmCard /> : null}
        {reviewingPoolTask &&
        (!reviewingPoolTask.chatSessionId ||
          reviewingPoolTask.chatSessionId === activeSessionId) ? (
          <AgentPoolAcceptanceCard task={reviewingPoolTask} />
        ) : null}
        {planActivityRows.map((activity) => (
          <AgentActivitySummaryRow
            key={activity.id}
            id={activity.id}
            status={activity.status}
            summary={activity.summary}
            onOpen={() => openActivity(activity.id)}
          />
        ))}
        {pendingDiagramSummary ? (
          <DiagramSummaryCard summary={pendingDiagramSummary} />
        ) : null}
        {pendingWireframeSummary ? (
          <WireframePackSummaryCard summary={pendingWireframeSummary} />
        ) : null}
        {pendingPlan && (chatMode === 'plan' || chatMode === 'change') && (
          <PlanReviewCard
            plan={pendingPlan}
            confirmed={planConfirmed}
            submittingClarification={refineLoading}
            onBuild={() => void confirmPlanBuild()}
            onRevise={() => revisePlan()}
            savingEdits={planSavingEdits}
            onSaveEdits={(patch) => {
              setPlanSavingEdits(true)
              void savePlanEdits(patch).finally(() => setPlanSavingEdits(false))
            }}
            onSaveToWorkspace={() => void savePlanToWorkspace()}
            onLoadFromWorkspace={() => void loadPlanFromWorkspace(pendingPlan.id)}
            workspacePlans={workspacePlans}
            onBrowseWorkspacePlans={() => {
              void listWorkspacePlans().then((plans) => {
                setWorkspacePlans(plans)
                if (plans.length === 0) {
                  useWorkbenchStore.getState().pushToast({
                    type: 'info',
                    message: ts('plan.noWorkspacePlans'),
                    autoDismiss: 2500,
                  })
                }
              })
            }}
            onSelectWorkspacePlan={(planId) => {
              void loadPlanFromWorkspace(planId)
              setWorkspacePlans([])
            }}
            onSubmitClarification={(answers) => void submitPlanClarification(answers)}
          />
        )}
        {pendingPlan?.diagramRefs?.length && (chatMode === 'plan' || chatMode === 'change') ? (
          <div className={styles.modeDiagramRefs}>
            {pendingPlan.diagramRefs.map((diagramRef) => (
              <DiagramRefCard key={diagramRef.refId} diagramRef={diagramRef} from="chat" />
            ))}
          </div>
        ) : null}
        {(chatMode === 'plan' || chatMode === 'change') && !pendingPlan && (
          <div className={styles.returnToPlanBar}>
            <button
              type="button"
              className={styles.returnToPlanBtn}
              onClick={() => {
                void listWorkspacePlans().then((plans) => {
                  setWorkspacePlans(plans)
                  if (plans.length === 0) {
                    useWorkbenchStore.getState().pushToast({
                      type: 'info',
                      message: ts('plan.noWorkspacePlans'),
                      autoDismiss: 2500,
                    })
                  }
                })
              }}
            >
              {ts('plan.openSavedPlan')}
            </button>
            {workspacePlans.length > 0 ? (
              <select
                className={styles.planSelect}
                defaultValue=""
                onChange={(event) => {
                  const value = event.target.value
                  if (!value) return
                  void loadPlanFromWorkspace(value)
                  setWorkspacePlans([])
                }}
              >
                <option value="" disabled>
                  {ts('plan.selectWorkspacePlanPlaceholder')}
                </option>
                {workspacePlans.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.objective}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        )}
        {lastBuiltPlan && chatMode === 'change' && !pendingPlan && (
          <div className={styles.returnToPlanBar}>
            <button type="button" className={styles.returnToPlanBtn} onClick={() => returnToPlan()}>
              {ts('plan.returnToPlan')}
            </button>
          </div>
        )}
        {debugActivityRows.map((activity) => (
          <AgentActivitySummaryRow
            key={activity.id}
            id={activity.id}
            status={activity.status}
            summary={activity.summary}
            onOpen={() => openActivity(activity.id)}
          />
        ))}
        {chatMode === 'debug' && debugSession && (
          <DebugSessionPanel
            session={debugSession}
            fixInProgress={refineLoading || flowStatus === 'running'}
            onReproduced={() => void submitDebugRepro()}
            onConfirmFix={() => void confirmDebugFix()}
            fixPending={debugFixPending}
            onMarkFixed={requestDebugCleanup}
            onConfirmBugAlignment={(bugs) => void confirmBugAlignment(bugs)}
            onMarkBugFixed={(bugId) => void markBugFixed(bugId)}
          />
        )}
        {chatMode === 'debug' && debugSession?.diagramRefs?.length ? (
          <div className={styles.modeDiagramRefs}>
            {debugSession.diagramRefs.map((diagramRef) => (
              <DiagramRefCard key={diagramRef.refId} diagramRef={diagramRef} from="chat" />
            ))}
          </div>
        ) : null}
        {chatMode === 'debug' && debugSession && !refineLoading && flowStatus !== 'running' ? (
          <div className={styles.debugChatCta}>
            {debugSession.phase === 'hypothesize' ? (
              <button
                type="button"
                className={styles.debugCtaButton}
                onClick={() => void submitDebugRepro()}
              >
                {ts('debug.chatCtaContinue')}
              </button>
            ) : null}
            {debugSession.phase === 'reproduce' ? (
              <button
                type="button"
                className={styles.debugCtaButton}
                onClick={() => void submitDebugRepro()}
              >
                {ts('debug.chatCtaReproduce')}
              </button>
            ) : null}
            {debugSession.phase === 'fix' ? (
              <button
                type="button"
                className={styles.debugCtaButton}
                onClick={() => void confirmDebugFix()}
              >
                {ts('debug.chatCtaApplyFix')}
              </button>
            ) : null}
            {debugSession.phase === 'verify' ? (
              <button
                type="button"
                className={styles.debugCtaButton}
                onClick={requestDebugCleanup}
              >
                {ts('debug.chatCtaMarkFixed')}
              </button>
            ) : null}
          </div>
        ) : null}
        {(chatMode === 'deeptalk' ||
          (chatMode === 'ask' && askSubMode === 'first_principles')) &&
        pendingFirstPrinciples?.status === 'layer_active' ? (
          <FirstPrinciplesLayerCard
            session={pendingFirstPrinciples}
            submitting={firstPrinciplesBusy}
            onAnswer={(input) => void answerFirstPrinciplesQuestion(input)}
          />
        ) : null}
        {(chatMode === 'deeptalk' ||
          (chatMode === 'ask' && askSubMode === 'first_principles')) &&
        pendingFirstPrinciples?.status === 'scope_active' ? (
          <ScopeRoundCard
            key={`${pendingFirstPrinciples.id}-${pendingFirstPrinciples.scopeRoundIndex ?? 0}`}
            session={pendingFirstPrinciples}
            submitting={firstPrinciplesBusy}
            onSubmit={(answers) => void answerFirstPrinciplesScopeRound(answers)}
          />
        ) : null}
        {(chatMode === 'deeptalk' ||
          (chatMode === 'ask' && askSubMode === 'first_principles')) &&
        pendingFirstPrinciples?.status === 'conflict' ? (
          <FirstPrinciplesConflictCard
            session={pendingFirstPrinciples}
            submitting={firstPrinciplesBusy}
            onResolve={(resolution, rephraseText) =>
              void resolveFirstPrinciplesConflict(resolution, rephraseText)
            }
          />
        ) : null}
        {(chatMode === 'deeptalk' ||
          (chatMode === 'ask' && askSubMode === 'first_principles')) &&
        pendingFirstPrinciples &&
        (pendingFirstPrinciples.status === 'thesis_review' ||
          pendingFirstPrinciples.status === 'concluded') ? (
          <>
            <ThesisReviewCard
              session={pendingFirstPrinciples}
              submitting={firstPrinciplesBusy}
              onConfirm={(thesis, ack, writeFeature) =>
                void confirmFirstPrinciplesThesis(thesis, ack, writeFeature)
              }
              onPivot={() => void pivotFirstPrinciples()}
            />
            <ThesisHandoffBar
              session={pendingFirstPrinciples}
              busy={firstPrinciplesBusy}
              onHandoff={(target) => void handoffFirstPrinciples(target)}
            />
          </>
        ) : null}
        {runActivityRows.map((activity) => (
          <AgentActivitySummaryRow
            key={activity.id}
            id={activity.id}
            status={activity.status}
            summary={activity.summary}
            onOpen={() => openActivity(activity.id)}
          />
        ))}
        {refineLoading && (
          <AgentActivityIndicator
            className={styles.refiningStatus}
            variant="pill"
            state="composing"
            label={ts('chat.refining')}
          />
        )}
        {firstPrinciplesStarting && (
          <AgentActivityIndicator
            className={styles.refiningStatus}
            variant="pill"
            state="composing"
            label={ts('firstPrinciples.startingLabel')}
          />
        )}
        </>
        )}
        </div>
        <ConversationNavRail
          turns={navTurns}
          scrollParentRef={messagesRef}
          scopeRef={panelRef}
          modeLabel={chatModeNavLabel}
          flashClassName={styles.navFlash}
        />
      </div>
      <form className={styles.inputArea} onSubmit={handleSubmit}>
        {pendingChangesDrawerVisible && diffFileStats.length > 0 ? (
          <PendingChangesDrawer
            files={diffFileStats}
            expanded={pendingChangesDrawerExpanded}
            undoMode={pendingChangesUndoMode}
            undoLoading={undoLoading}
            onToggleExpanded={() =>
              setPendingChangesDrawerExpanded(!pendingChangesDrawerExpanded)}
            onReview={() => void navigateToDiffReviewFile()}
            onReviewFile={(path) => void navigateToDiffReviewFile(path)}
            onUndoAll={() => void undoAllPendingChanges()}
          />
        ) : null}

        <div className={styles.inputStack}>
          <LoopAuthoringBanner />
          {activeCustomModeSkillId ? (
            <div
              className={styles.customModeChip}
              style={
                customModeMeta?.color
                  ? { borderColor: customModeMeta.color, ['--custom-mode-accent' as string]: customModeMeta.color }
                  : undefined
              }
            >
              <ActiveCustomModeIcon
                key={`${project?.projectId ?? ''}:${activeCustomModeSkillId}`}
                storageId={`${project?.projectId ?? ''}:${activeCustomModeSkillId}`}
                icon={customModeMeta?.icon}
                className={styles.customModeIcon}
                color={customModeMeta?.color}
              />
              <span>
                {ts('chat.customModeActive', {
                  name: customModeMeta?.name ?? activeCustomModeSkillId,
                })}
              </span>
              <div className={styles.suggestPlanActions}>
                <button
                  type="button"
                  className={styles.returnToPlanBtn}
                  onClick={() => exitCustomMode()}
                >
                  {ts('chat.exitCustomMode')}
                </button>
              </div>
            </div>
          ) : null}
          {!suggestPlanDismissed &&
          (chatMode === 'change' || chatMode === 'ask') &&
          shouldSuggestPlanMode(composerDraft.text, chatMode) ? (
            <div className={styles.suggestPlanBanner}>
              <span>{ts('plan.suggestBanner')}</span>
              <div className={styles.suggestPlanActions}>
                <button
                  type="button"
                  className={styles.returnToPlanBtn}
                  onClick={() => {
                    useWorkbenchStore.getState().setComposerPin('plan')
                    setSuggestPlanDismissed(true)
                  }}
                >
                  {ts('plan.suggestBannerAction')}
                </button>
                <button
                  type="button"
                  className={styles.returnToPlanBtn}
                  onClick={() => setSuggestPlanDismissed(true)}
                >
                  {ts('plan.suggestBannerDismiss')}
                </button>
              </div>
            </div>
          ) : null}
          <VoiceInputErrorBanner
            errorKey={voiceState.error}
            onDismiss={dismissError}
            labels={voiceLabels}
          />
          {pendingWorkforceDraft && pendingWorkforceDraft.source === 'chat' ? (
            <AgentDraftCard
              draft={pendingWorkforceDraft.draft}
              source="chat"
              busy={workforceDraftBusy}
              onChange={updatePendingWorkforceDraft}
              onCancel={() => dismissWorkforceDraft()}
              onConfirm={(options) => {
                setWorkforceDraftBusy(true)
                void confirmWorkforceDraft(options)
                  .catch(() => undefined)
                  .finally(() => setWorkforceDraftBusy(false))
              }}
            />
          ) : null}
          {routePreview ? (
            <SessionRoutePreview
              suggestion={routePreview}
              canSend={Boolean(composerDraft.text.trim()) && canSubmit}
              onConfirmAndSend={() => {
                const latestDraft = useWorkbenchStore.getState().composerDraft
                if (latestDraft.text.trim()) void sendPrompt(latestDraft)
              }}
            />
          ) : null}
          {queuedPrompts.length > 0 ? (
            <div className={styles.queuedPrompts} data-testid="queued-prompts">
              <div className={styles.queuedPromptsHeader}>
                <span className={styles.queuedPromptsTitle}>
                  {ts('chat.queuedPromptsTitle')}
                </span>
                <button
                  type="button"
                  className={styles.queuedPromptsClear}
                  onClick={() => clearQueuedPrompts()}
                >
                  {ts('chat.queuedPromptsClear')}
                </button>
              </div>
              <ul className={styles.queuedPromptList}>
                {queuedPrompts.map((item) => (
                  <li key={item.id} className={styles.queuedPromptItem}>
                    <span className={styles.queuedPromptText} title={item.draft.text}>
                      {item.draft.text}
                    </span>
                    <button
                      type="button"
                      className={styles.queuedPromptRemove}
                      aria-label={ts('chat.queuedPromptRemove')}
                      onClick={() => removeQueuedPrompt(item.id)}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <PromptComposer
            draft={composerDraft}
            onDraftChange={setComposerDraft}
            onModeSelect={(mode) => void setChatMode(mode)}
            onChatModeChange={(mode) => {
              cancelCreateAgentComposer()
              void setChatMode(mode)
            }}
            onUseAsCustomMode={(skillId) => setActiveCustomModeSkillId(skillId)}
            disabled={refineLoading && flowStatus !== 'running'}
            chatMode={chatMode}
            submitDisabled={
              !composerDraft.text.trim() ||
              (refineLoading && !agentStopVisible) ||
              (!createAgentComposerActive && !canSubmit && !agentStopVisible)
            }
            stopVisible={agentStopVisible}
            onStop={() => void stopAgentRun()}
            onSubmit={() => {
              if (isRecording || isTranscribing) stopVoice()
              if (createAgentComposerActive) {
                if (composerDraft.text.trim()) void sendPrompt(composerDraft)
                return
              }
              // sendPrompt queues when a turn is active; otherwise requires canSubmit.
              if (composerDraft.text.trim() && (canSubmit || agentStopVisible)) {
                void sendPrompt(composerDraft)
              }
            }}
            onQueue={() => {
              if (isRecording || isTranscribing) stopVoice()
              if (composerDraft.text.trim()) void sendPrompt(composerDraft)
            }}
            routeVisible={routeEnabled}
            routeDisabled={
              !draftHasContent(composerDraft) ||
              refineLoading ||
              createAgentComposerActive
            }
            routeBusy={routeMatching}
            routeTitle={
              !draftHasContent(composerDraft)
                ? ts('chat.sessionRoute.disabledEmpty')
                : refineLoading
                  ? ts('chat.sessionRoute.disabledRefining')
                  : createAgentComposerActive
                    ? ts('chat.sessionRoute.disabledCreateAgent')
                    : ts('chat.sessionRoute.buttonTitle')
            }
            onRoute={() => {
              void routeFromDraft(composerDraft)
            }}
            voice={{
              isRecording,
              isTranscribing,
              busyLabel: voiceBusyLabel,
              labels: voiceLabels,
              micDisabled: refineLoading,
              isSupported,
              onMicToggle: handleVoiceToggle,
            }}
            placeholder={
              createAgentComposerActive
                ? ts('workforce.createAgentPlaceholder')
                : ts(
                    chatMode === 'deeptalk' ||
                      (chatMode === 'ask' && askSubMode === 'first_principles')
                      ? 'chat.deeptalkPlaceholder'
                      : chatMode === 'ask'
                        ? 'chat.askPlaceholder'
                        : chatMode === 'plan'
                          ? pendingPlan?.status === 'needs_clarification'
                            ? 'plan.planClarificationPlaceholder'
                            : 'chat.planPlaceholder'
                          : chatMode === 'debug'
                            ? 'chat.debugPlaceholder'
                            : 'chat.placeholder',
                  )
            }
            onKeyDownExtra={(event) => {
              if (event.key === 'Escape' && createAgentComposerActive) {
                event.preventDefault()
                cancelCreateAgentComposer()
                return
              }
              if (event.key === 'Escape' && (isRecording || isTranscribing)) {
                event.preventDefault()
                setComposerDraft(setComposerText(composerDraft, baseInputRef.current))
                cancelVoice()
                return
              }
              if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.code === 'Space') {
                event.preventDefault()
                handleVoiceToggle()
                return
              }
              if (event.key === 'Tab' && event.shiftKey) {
                event.preventDefault()
                void setChatMode(cycleChatMode(chatMode))
              }
            }}
          />
        </div>
      </form>
    </div>
  )
}
