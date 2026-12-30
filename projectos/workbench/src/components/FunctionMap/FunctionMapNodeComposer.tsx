import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { NodeToolbar, Position, useStoreApi } from '@xyflow/react'
import { MessageSquare } from 'lucide-react'
import type { AgentDefinition, ComposerDraft } from '@contracts/index'
import { useI18n } from '../../i18n'
import {
  mapNodeComposerDraft,
  mapNodeTurnGateFromWorkbench,
  mapNodeTurnHasMapConfirmableGate,
  mapNodeTurnNeedsConfirmation,
  resolveMapNodeComposerStatus,
  useMapNodeComposerStore,
} from '../../state/mapNodeComposerStore'
import { useWorkbenchStore, type ChatMode } from '../../state/workbenchStore'
import { useAutoResizeTextarea } from '../../hooks/useAutoResizeTextarea'
import AttachmentChips from '../ChatPanel/composer/AttachmentChips'
import ComposerModeSwitch from '../ChatPanel/composer/ComposerModeSwitch'
import ComposerModelThinkingMenu from '../ChatPanel/composer/ComposerModelThinkingMenu'
import ComposerSendStopButton from '../ChatPanel/composer/ComposerSendStopButton'
import ComposerTriggerMenu from '../ChatPanel/composer/ComposerTriggerMenu'
import { handleComposerReactKeyDown, isComposerImeComposing } from '../ChatPanel/composer/composerKeyboard'
import {
  appendAttachment,
  detectComposerTrigger,
  removeAttachment,
  removeTriggerToken,
  setComposerText,
} from '../ChatPanel/composer/composerTokens'
import {
  attachmentFromMenuItem,
  useComposerContextItems,
} from '../ChatPanel/composer/useComposerContextItems'
import { useComposePromptVoice } from '../ChatPanel/composer/useComposePromptVoice'
import {
  VoiceInputDock,
  VoiceInputErrorBanner,
} from '../ChatPanel/VoiceInputControls'
import Button from '../ui/Button'
import { useFunctionMap } from './FunctionMapContext'
import FunctionMapNodeConfirmHost from './FunctionMapNodeConfirmHost'
import { codeNodeDisplayTitle, isCodeElementNode } from './codeNodeInteraction'
import { resolvePreviewViewportBounds } from './mapHoverPreview'
import styles from './FunctionMapNodeComposer.module.css'

function previewText(content: string, limit = 180): string {
  const compact = content.replace(/\s+/g, ' ').trim()
  if (compact.length <= limit) return compact
  return `${compact.slice(0, limit).trimEnd()}…`
}

export default function FunctionMapNodeComposer() {
  const { ts } = useI18n()
  const map = useFunctionMap()
  const open = useMapNodeComposerStore((s) => s.open)
  const collapsed = useMapNodeComposerStore((s) => s.collapsed)
  const nodeId = useMapNodeComposerStore((s) => s.nodeId)
  const drafts = useMapNodeComposerStore((s) => s.drafts)
  const sending = useMapNodeComposerStore((s) => s.sending)
  const previewFromIndex = useMapNodeComposerStore((s) => s.previewFromIndex)
  const mapTurnActive = useMapNodeComposerStore((s) => s.mapTurnActive)
  const setDraft = useMapNodeComposerStore((s) => s.setDraft)
  const send = useMapNodeComposerStore((s) => s.send)
  const close = useMapNodeComposerStore((s) => s.close)
  const expand = useMapNodeComposerStore((s) => s.expand)
  const openSessionInChat = useMapNodeComposerStore((s) => s.openSessionInChat)
  const syncMapTurnConfirmation = useMapNodeComposerStore((s) => s.syncMapTurnConfirmation)

  const chatMode = useWorkbenchStore((s) => s.chatMode)
  const setChatMode = useWorkbenchStore((s) => s.setChatMode)
  const settings = useWorkbenchStore((s) => s.settings)
  const selectedModelProfileId = useWorkbenchStore((s) => s.selectedModelProfileId)
  const selectChatModel = useWorkbenchStore((s) => s.selectChatModel)
  const setThinkingDepth = useWorkbenchStore((s) => s.setThinkingDepth)
  const setSettingsOpen = useWorkbenchStore((s) => s.setSettingsOpen)
  const modelSelectionPending = useWorkbenchStore((s) => s.modelSelectionPending)
  const executorOptions = useWorkbenchStore((s) => s.executorOptions)
  const selectedRuntimeId = useWorkbenchStore((s) => s.selectedRuntimeId)
  const selectRuntimeExecutor = useWorkbenchStore((s) => s.selectRuntimeExecutor)
  const client = useWorkbenchStore((s) => s.client)
  const project = useWorkbenchStore((s) => s.project)
  const activeAgentDefinitionId = useWorkbenchStore((s) => s.activeAgentDefinitionId)
  const activeAgentDisplayName = useWorkbenchStore((s) => s.activeAgentDisplayName)
  const setActiveAgentDefinitionId = useWorkbenchStore((s) => s.setActiveAgentDefinitionId)
  const composerPin = useWorkbenchStore((s) => s.composerPin)
  const setComposerPin = useWorkbenchStore((s) => s.setComposerPin)
  const flowStatus = useWorkbenchStore((s) => s.flowStatus)
  const refineLoading = useWorkbenchStore((s) => s.refineLoading)
  const stopAgentRun = useWorkbenchStore((s) => s.stopAgentRun)
  const messages = useWorkbenchStore((s) => s.messages)
  const pendingIntent = useWorkbenchStore((s) => s.pendingIntent)
  const pendingRoutingConfirm = useWorkbenchStore((s) => s.pendingRoutingConfirm)
  const pendingPlan = useWorkbenchStore((s) => s.pendingPlan)
  const planConfirmed = useWorkbenchStore((s) => s.planConfirmed)
  const pendingRefinement = useWorkbenchStore((s) => s.pendingRefinement)
  const refinementConfirmed = useWorkbenchStore((s) => s.refinementConfirmed)
  const runDecisions = useWorkbenchStore((s) => s.runDecisions)
  const generatedDiff = useWorkbenchStore((s) => s.generatedDiff)
  const activeRunId = useWorkbenchStore((s) => s.activeRunId)
  const applyResult = useWorkbenchStore((s) => s.applyResult)
  const pendingChangesDrawerDismissedRunId = useWorkbenchStore(
    (s) => s.pendingChangesDrawerDismissedRunId,
  )
  const approveRequestIntent = useWorkbenchStore((s) => s.approveRequestIntent)
  const verificationCommandApproval = useWorkbenchStore((s) => s.verificationCommandApproval)
  const approveFromGraph = useWorkbenchStore((s) => s.approveFromGraph)
  const rejectFromGraph = useWorkbenchStore((s) => s.rejectFromGraph)
  const locale = useWorkbenchStore((s) => s.locale)

  const node =
    nodeId
      ? map.nodes.find((candidate) => candidate.id === nodeId) ??
        map.graphNodes.find((candidate) => candidate.id === nodeId) ??
        null
      : null

  const draft = mapNodeComposerDraft(drafts, nodeId)
  const textareaRef = useAutoResizeTextarea(draft.text, 168, chatMode)
  const draftRef = useRef(draft)
  draftRef.current = draft
  const [menuOpen, setMenuOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [trigger, setTrigger] = useState<ReturnType<typeof detectComposerTrigger>>(null)
  const [workforceAgents, setWorkforceAgents] = useState<AgentDefinition[]>([])
  const [agentsLoading, setAgentsLoading] = useState(false)
  const [agentsLoaded, setAgentsLoaded] = useState(false)

  const menuItems = useComposerContextItems({
    triggerKind: trigger?.kind ?? null,
    query: trigger?.query ?? '',
  })

  const updateDraft = useCallback(
    (next: ComposerDraft) => {
      if (!nodeId) return
      setDraft(nodeId, next)
    },
    [nodeId, setDraft],
  )

  const composeVoice = useComposePromptVoice({
    locale,
    disabled: !open || collapsed,
    getText: () => draftRef.current.text,
    setText: (text) => updateDraft(setComposerText(draftRef.current, text)),
    onSubmit: () => {
      void send()
    },
  })

  useEffect(() => {
    if (!open || collapsed) return
    const frame = requestAnimationFrame(() => {
      const textarea = textareaRef.current
      if (!textarea) return
      textarea.focus({ preventScroll: true })
      const end = textarea.value.length
      textarea.setSelectionRange(end, end)
    })
    return () => cancelAnimationFrame(frame)
  }, [collapsed, nodeId, open, textareaRef])

  useEffect(() => {
    setMenuOpen(false)
    setTrigger(null)
  }, [nodeId, open])

  useEffect(() => {
    setActiveIndex(0)
  }, [menuItems.length, trigger?.query])

  const syncTrigger = useCallback(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    const next = detectComposerTrigger(textarea.value, textarea.selectionStart)
    setTrigger(next)
    setMenuOpen(Boolean(next))
  }, [textareaRef])

  const handleSelect = (item: (typeof menuItems)[number]) => {
    const result = attachmentFromMenuItem(item)
    let nextDraft = trigger
      ? { ...draft, text: removeTriggerToken(draft.text, trigger) }
      : draft
    if (result.mode) void setChatMode(result.mode)
    if (result.invokedSkillId) {
      nextDraft = { ...nextDraft, invokedSkillId: result.invokedSkillId }
    }
    if (result.attachment) {
      nextDraft = appendAttachment(nextDraft, result.attachment)
    }
    updateDraft(nextDraft)
    setMenuOpen(false)
    setTrigger(null)
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const running = flowStatus === 'running' || refineLoading || sending
  const lastAssistant = useMemo(() => {
    for (let index = messages.length - 1; index >= previewFromIndex; index -= 1) {
      const message = messages[index]
      if (message?.role === 'assistant' && message.content.trim()) return message.content
    }
    return ''
  }, [messages, previewFromIndex])

  const canApproveIntent = Boolean(
    pendingIntent &&
      pendingIntent.status === 'draft' &&
      pendingIntent.questions.length === 0,
  )
  const needsRunApproval = verificationCommandApproval?.status === 'approval_required'
  const turnGate = mapNodeTurnGateFromWorkbench({
    pendingRoutingConfirm,
    pendingIntent,
    pendingPlan,
    planConfirmed,
    pendingRefinement,
    refinementConfirmed,
    runDecisions,
    verificationCommandApproval,
    chatMode,
    generatedDiff,
    activeRunId,
    pendingChangesDrawerDismissedRunId,
    applyResult,
    settings,
  })
  const needsConfirm = mapNodeTurnNeedsConfirmation(turnGate)
  const mapConfirmable = mapNodeTurnHasMapConfirmableGate(turnGate)
  const confirmSyncKey = [
    pendingIntent?.id ?? '',
    pendingPlan?.id ?? '',
    pendingRoutingConfirm?.prompt ?? '',
    pendingRefinement?.id ?? '',
    activeRunId ?? '',
    String(generatedDiff?.files.length ?? 0),
  ].join(':')

  useEffect(() => {
    if (!open || !mapTurnActive || !needsConfirm) return
    if (mapConfirmable) expand()
    void syncMapTurnConfirmation()
  }, [
    confirmSyncKey,
    expand,
    mapConfirmable,
    mapTurnActive,
    needsConfirm,
    open,
    syncMapTurnConfirmation,
  ])

  const title = node
    ? isCodeElementNode(node)
      ? codeNodeDisplayTitle(node)
      : node.name
    : nodeId ?? ''
  const [shell, setShell] = useState<HTMLDivElement | null>(null)
  const flowStore = useStoreApi()
  const { viewportChromeRef, chromeInsetsRef } = map

  useLayoutEffect(() => {
    if (!shell || !nodeId) return
    const toolbar = shell.parentElement
    const flow = shell.closest<HTMLElement>('.react-flow')
    if (!toolbar || !flow) return

    let frame = 0
    const update = () => {
      const nodeElement = flow.querySelector<HTMLElement>(
        `.react-flow__node[data-id="${CSS.escape(nodeId)}"]`,
      )
      if (!nodeElement) return
      const chrome = viewportChromeRef.current
      const resolved = resolvePreviewViewportBounds({
        chromeRect: chrome?.getBoundingClientRect(),
        chromeInsets: chromeInsetsRef.current,
        flowRect: flow.getBoundingClientRect(),
      })
      const margin = 8
      const left = Math.max(0, resolved.left) + margin
      const top = Math.max(0, resolved.top) + margin
      const right = Math.min(window.innerWidth, resolved.right) - margin
      const bottom = Math.min(window.innerHeight, resolved.bottom) - margin
      shell.style.setProperty(
        '--node-composer-available-width',
        `${Math.max(0, right - left)}px`,
      )

      const anchor = nodeElement.getBoundingClientRect()
      const base = toolbar.getBoundingClientRect()
      const width = shell.offsetWidth
      const height = shell.offsetHeight
      const below = anchor.bottom + margin
      const above = anchor.top - margin - height
      let nextTop = below
      if (below + height > bottom) {
        if (
          above >= top ||
          anchor.top - top > bottom - anchor.bottom
        ) {
          nextTop = above
        }
      }
      nextTop = Math.max(top, Math.min(nextTop, bottom - height))
      const centeredLeft = anchor.left + anchor.width / 2 - width / 2
      let nextLeft = Math.max(left, Math.min(centeredLeft, right - width))
      for (const control of flow.querySelectorAll<HTMLElement>(
        '.react-flow__controls, .react-flow__minimap',
      )) {
        const obstacle = control.getBoundingClientRect()
        if (!obstacle.width || !obstacle.height) continue
        const overlaps =
          nextLeft < obstacle.right + margin &&
          nextLeft + width > obstacle.left - margin &&
          nextTop < obstacle.bottom + margin &&
          nextTop + height > obstacle.top - margin
        if (!overlaps) continue

        const candidates = [
          { x: obstacle.right + margin, y: nextTop },
          { x: obstacle.left - margin - width, y: nextTop },
          { x: nextLeft, y: obstacle.top - margin - height },
          { x: nextLeft, y: obstacle.bottom + margin },
        ].filter(
          (candidate) =>
            candidate.x >= left &&
            candidate.x + width <= right &&
            candidate.y >= top &&
            candidate.y + height <= bottom,
        )
        const currentLeft = nextLeft
        const currentTop = nextTop
        candidates.sort(
          (a, b) =>
            Math.abs(a.x - currentLeft) + Math.abs(a.y - currentTop) -
            (Math.abs(b.x - currentLeft) + Math.abs(b.y - currentTop)),
        )
        if (candidates[0]) {
          nextLeft = candidates[0].x
          nextTop = candidates[0].y
        }
      }
      const translate = `${nextLeft - base.left}px ${nextTop - base.top}px`
      if (shell.style.translate !== translate) shell.style.translate = translate
    }

    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        update()
      })
    }

    update()
    const resizeObserver = new ResizeObserver(schedule)
    resizeObserver.observe(shell)
    resizeObserver.observe(flow)
    if (viewportChromeRef.current) resizeObserver.observe(viewportChromeRef.current)
    const mutationObserver = new MutationObserver(schedule)
    mutationObserver.observe(toolbar, { attributes: true, attributeFilter: ['style'] })
    const unsubscribe = flowStore.subscribe((state, previous) => {
      if (
        state.transform !== previous.transform ||
        state.nodeLookup !== previous.nodeLookup ||
        state.nodes !== previous.nodes
      ) schedule()
    })
    window.addEventListener('resize', schedule)
    document.addEventListener('transitionend', schedule, true)

    return () => {
      cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      mutationObserver.disconnect()
      unsubscribe()
      window.removeEventListener('resize', schedule)
      document.removeEventListener('transitionend', schedule, true)
    }
  }, [shell, nodeId, flowStore, viewportChromeRef, chromeInsetsRef, map.chromeInsets])

  const loadWorkforceAgents = () => {
    if (!client?.listWorkforceAgents || !project || agentsLoaded || agentsLoading) return
    setAgentsLoading(true)
    void client
      .listWorkforceAgents({ projectId: project.projectId })
      .then((result) => {
        setWorkforceAgents(result.agents)
        setAgentsLoaded(true)
      })
      .catch(() => {
        setWorkforceAgents([])
        setAgentsLoaded(true)
      })
      .finally(() => {
        setAgentsLoading(false)
      })
  }

  if (!open || !nodeId || !node) return null

  const statusKind = resolveMapNodeComposerStatus({
    sending,
    refineLoading,
    flowStatus,
    lastAssistant,
    needsConfirm,
  })
  const statusLabel =
    statusKind === 'preparing'
      ? ts('map.nodeComposer.statusPreparing')
      : statusKind === 'changingCode'
        ? ts('map.nodeComposer.statusChangingCode')
        : statusKind === 'needsConfirm'
          ? ts('map.nodeComposer.statusNeedsConfirm')
          : statusKind === 'answered'
            ? ts('map.nodeComposer.statusAnswered')
            : ts('map.nodeComposer.statusReady')

  return (
    <NodeToolbar
      nodeId={nodeId}
      isVisible={open}
      position={Position.Bottom}
      offset={8}
      className={styles.toolbar}
    >
      <div
        ref={setShell}
        className={`${styles.shell} ${collapsed ? styles.shellCollapsed : ''} nodrag nopan nowheel`}
        role="group"
        aria-label={ts('map.nodeComposer.inputLabel', { name: title })}
        data-testid="function-map-node-composer"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {collapsed ? (
          <div className={styles.strip}>
            <button
              type="button"
              className={`${styles.stripMain} tech-focus`}
              onClick={() => expand()}
            >
              <span className={styles.stripTitle}>{title}</span>
              <span className={styles.stripStatus}>{statusLabel}</span>
              {lastAssistant && !running ? (
                <span className={styles.stripPreview}>{previewText(lastAssistant)}</span>
              ) : pendingIntent ? (
                <span className={styles.stripPreview}>{previewText(pendingIntent.goal)}</span>
              ) : null}
            </button>
            <div className={styles.stripActions}>
              {needsRunApproval ? (
                <>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void approveFromGraph()}
                  >
                    {ts('map.liveGraph.approve')}
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => rejectFromGraph()}
                  >
                    {ts('map.liveGraph.reject')}
                  </Button>
                </>
              ) : null}
              {canApproveIntent ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void approveRequestIntent()}
                >
                  {ts('intent.approve')}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void openSessionInChat()}
              >
                {ts('map.nodeComposer.openInChat')}
              </Button>
              {running ? (
                <ComposerSendStopButton
                  stopVisible
                  onStop={() => void stopAgentRun()}
                />
              ) : null}
            </div>
          </div>
        ) : (
          <>
            <FunctionMapNodeConfirmHost />
            {composeVoice.voice.state.error ? (
              <VoiceInputErrorBanner
                errorKey={composeVoice.voice.state.error}
                onDismiss={composeVoice.voice.dismissError}
                labels={composeVoice.voiceLabels}
              />
            ) : null}
            <AttachmentChips
              attachments={draft.attachments}
              invokedSkillLabel={draft.invokedSkillId}
              onRemove={(attachmentId) =>
                updateDraft(removeAttachment(draft, attachmentId))
              }
              onClearSkill={() =>
                updateDraft({ ...draft, invokedSkillId: undefined })
              }
            />
            <div className={styles.body}>
              <ComposerTriggerMenu
                open={menuOpen}
                items={menuItems}
                activeIndex={activeIndex}
                onSelect={handleSelect}
                onClose={() => {
                  setMenuOpen(false)
                  setTrigger(null)
                }}
                emptyLabel={ts('composer.empty')}
              />
              <textarea
                ref={textareaRef}
                className={styles.input}
                value={draft.text}
                rows={1}
                placeholder={ts('map.nodeComposer.placeholder', { name: title })}
                aria-label={ts('map.nodeComposer.inputLabel', { name: title })}
                title={ts('map.nodeComposer.inputLabel', { name: title })}
                onChange={(event) => {
                  const next = setComposerText(draft, event.target.value)
                  updateDraft(next)
                  composeVoice.syncBaseFromExternalText(event.target.value)
                  requestAnimationFrame(syncTrigger)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && isComposerImeComposing(event)) return
                  if (menuOpen && menuItems.length > 0) {
                    if (event.key === 'ArrowDown') {
                      event.preventDefault()
                      setActiveIndex((index) => (index + 1) % menuItems.length)
                      return
                    }
                    if (event.key === 'ArrowUp') {
                      event.preventDefault()
                      setActiveIndex((index) => (index - 1 + menuItems.length) % menuItems.length)
                      return
                    }
                    if (event.key === 'Enter' || event.key === 'Tab') {
                      event.preventDefault()
                      const item = menuItems[activeIndex]
                      if (item && !item.disabled) handleSelect(item)
                      return
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      setMenuOpen(false)
                      setTrigger(null)
                      return
                    }
                  }
                  if (
                    event.key === 'Escape' &&
                    (composeVoice.voice.isRecording || composeVoice.voice.isTranscribing)
                  ) {
                    event.preventDefault()
                    composeVoice.cancelVoice()
                    return
                  }
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    close()
                    return
                  }
                  handleComposerReactKeyDown(event, {
                    canSend: Boolean(draft.text.trim()) && !running && !modelSelectionPending,
                    stopVisible: running,
                    onSend: () => {
                      if (composeVoice.voice.isRecording || composeVoice.voice.isTranscribing) {
                        composeVoice.stopVoice()
                      }
                      void send()
                    },
                    getValue: () => draft.text,
                    setValue: (next, cursor) => {
                      updateDraft(setComposerText(draft, next))
                      requestAnimationFrame(() => {
                        const el = textareaRef.current
                        if (!el) return
                        el.selectionStart = cursor
                        el.selectionEnd = cursor
                      })
                    },
                    getTextarea: () => textareaRef.current,
                  })
                }}
                onKeyUp={syncTrigger}
                onClick={syncTrigger}
              />
            </div>
            <div className={styles.footer}>
              <div className={styles.leftCluster}>
                <ComposerModeSwitch
                  compact
                  mode={chatMode}
                  agentDefinitionId={activeAgentDefinitionId}
                  agentDisplayName={activeAgentDisplayName}
                  composerPin={composerPin}
                  onComposerPinChange={setComposerPin}
                  agents={workforceAgents}
                  agentsLoading={agentsLoading}
                  onAgentFlyoutOpen={loadWorkforceAgents}
                  onModeChange={(next) => void setChatMode(next as ChatMode)}
                  onSelectGeneralAgent={() => setActiveAgentDefinitionId(null)}
                  onSelectAgent={(definitionId, displayName) => {
                    setActiveAgentDefinitionId(definitionId, displayName)
                  }}
                />
                <ComposerModelThinkingMenu
                  compact
                  modelProfiles={settings?.modelProfiles ?? []}
                  selectedModelProfileId={selectedModelProfileId}
                  thinkingDepth={settings?.execution.thinkingDepth ?? 'medium'}
                  presentationMode={settings?.presentationMode ?? false}
                  onSelectModel={(profileId) => {
                    selectRuntimeExecutor(null)
                    return selectChatModel(profileId)
                  }}
                  modelSelectionPending={modelSelectionPending}
                  runtimes={chatMode === 'change' ? executorOptions : []}
                  selectedRuntimeId={chatMode === 'change' ? selectedRuntimeId : null}
                  onSelectRuntime={selectRuntimeExecutor}
                  onSelectThinkingDepth={(depth) => {
                    void setThinkingDepth(depth)
                  }}
                  onConfigureModels={() => setSettingsOpen(true)}
                />
              </div>
              <div className={styles.rightCluster}>
                <button
                  type="button"
                  className={`${styles.iconBtn} tech-focus`}
                  onClick={() => void openSessionInChat()}
                  aria-label={ts('map.nodeComposer.openInChat')}
                  title={ts('map.nodeComposer.openInChat')}
                >
                  <MessageSquare size={16} aria-hidden />
                </button>
                <VoiceInputDock {...composeVoice.dockProps} inline />
                <ComposerSendStopButton
                  stopVisible={running}
                  onStop={() => void stopAgentRun()}
                  sendDisabled={!draft.text.trim() || modelSelectionPending}
                  onSend={() => {
                    if (composeVoice.voice.isRecording || composeVoice.voice.isTranscribing) {
                      composeVoice.stopVoice()
                    }
                    void send()
                  }}
                />
              </div>
            </div>
          </>
        )}
      </div>
    </NodeToolbar>
  )
}
