import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ComposerDraft } from '@contracts/index'
import { useAutoResizeTextarea } from '../../../hooks/useAutoResizeTextarea'
import { useI18n } from '../../../i18n'
import { useWorkbenchStore, type ChatMode } from '../../../state/workbenchStore'
import type { ComposerStageSlot } from '../../SpatialComposeHub/composerHubPrompt'
import AttachmentChips from './AttachmentChips'
import ComposerControlBar from './ComposerControlBar'
import ComposerStageDock from './ComposerStageDock'
import ComposerTriggerMenu from './ComposerTriggerMenu'
import ContextUsageCard from './ContextUsageCard'
import { CONTEXT_USAGE_CARD_ID, buildContextUsageMetrics } from './contextUsageMetrics'
import { handleComposerReactKeyDown } from './composerKeyboard'
import {
  appendAttachment,
  detectComposerTrigger,
  draftHasContent,
  removeAttachment,
  removeTriggerToken,
  setComposerText,
} from './composerTokens'
import styles from './PromptComposer.module.css'
import {
  attachmentFromMenuItem,
  useComposerContextItems,
} from './useComposerContextItems'

interface VoiceProps {
  isRecording: boolean
  isTranscribing: boolean
  busyLabel?: string
  labels: {
    start: string
    stop: string
    recording: string
  }
  micDisabled?: boolean
  isSupported: boolean
  onMicToggle: () => void
}

interface PromptComposerProps {
  draft: ComposerDraft
  onDraftChange: (draft: ComposerDraft) => void
  onModeSelect?: (mode: ChatMode) => void
  onChatModeChange: (mode: ChatMode) => void
  onUseAsCustomMode?: (skillId: string) => void
  disabled?: boolean
  placeholder: string
  chatMode: ChatMode
  submitDisabled: boolean
  stopVisible?: boolean
  onStop?: () => void
  /** Called on Enter when send is allowed (after menu handling). */
  onSubmit?: () => void
  /**
   * Called on Enter while a run is active (stop visible) to queue a follow-up.
   * Defaults to `onSubmit` so sendPrompt can decide whether to queue or send.
   */
  onQueue?: () => void
  voice: VoiceProps
  onKeyDownExtra?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void
  routeVisible?: boolean
  routeDisabled?: boolean
  routeBusy?: boolean
  routeTitle?: string
  onRoute?: () => void
}

export default function PromptComposer({
  draft,
  onDraftChange,
  onModeSelect,
  onChatModeChange,
  onUseAsCustomMode,
  disabled = false,
  placeholder,
  chatMode,
  submitDisabled,
  stopVisible = false,
  onStop,
  onSubmit,
  onQueue,
  voice,
  onKeyDownExtra,
  routeVisible = false,
  routeDisabled = true,
  routeBusy = false,
  routeTitle,
  onRoute,
}: PromptComposerProps) {
  const { ts } = useI18n()
  const textareaRef = useAutoResizeTextarea(draft.text, 240, chatMode)
  const [menuOpen, setMenuOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [trigger, setTrigger] = useState<ReturnType<typeof detectComposerTrigger>>(null)
  const [usageOpen, setUsageOpen] = useState(false)
  const [usageDetailed, setUsageDetailed] = useState(true)
  const [stageSlot, setStageSlot] = useState<ComposerStageSlot | null>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  const latestContextAssembly = useWorkbenchStore((s) => s.latestContextAssembly)
  const usageMetrics = useMemo(
    () => buildContextUsageMetrics(latestContextAssembly),
    [latestContextAssembly],
  )

  const menuItems = useComposerContextItems({
    triggerKind: trigger?.kind ?? null,
    query: trigger?.query ?? '',
  })

  const invokedSkillLabel = useMemo(() => {
    if (!draft.invokedSkillId) return undefined
    const match = menuItems.find((item) => item.id === `skill:${draft.invokedSkillId}`)
    return match?.label.replace(/^\//u, '') ?? draft.invokedSkillId
  }, [draft.invokedSkillId, menuItems])

  useEffect(() => {
    setActiveIndex(0)
  }, [menuItems.length, trigger?.query])

  useEffect(() => {
    if (!usageOpen) return
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (composerRef.current?.contains(target)) return
      const card = document.getElementById(CONTEXT_USAGE_CARD_ID)
      if (card?.contains(target)) return
      setUsageOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setUsageOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [usageOpen])

  const syncTrigger = useCallback(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    const next = detectComposerTrigger(textarea.value, textarea.selectionStart)
    setTrigger(next)
    setMenuOpen(Boolean(next))
  }, [textareaRef])

  const handleSelect = (
    item: (typeof menuItems)[number],
    options?: { useAsMode?: boolean },
  ) => {
    const result = attachmentFromMenuItem(item)
    let nextDraft = trigger
      ? { ...draft, text: removeTriggerToken(draft.text, trigger) }
      : draft
    if (result.mode && onModeSelect) {
      onModeSelect(result.mode)
    }
    const customModeId =
      result.customModeSkillId ??
      (options?.useAsMode && result.invokedSkillId ? result.invokedSkillId : undefined)
    if (customModeId && onUseAsCustomMode) {
      onUseAsCustomMode(customModeId)
    } else if (result.invokedSkillId) {
      nextDraft = { ...nextDraft, invokedSkillId: result.invokedSkillId }
    }
    if (result.attachment) {
      nextDraft = appendAttachment(nextDraft, result.attachment)
    }
    onDraftChange(nextDraft)
    setMenuOpen(false)
    setTrigger(null)
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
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
        if (item && !item.disabled) {
          handleSelect(item, {
            useAsMode: event.key === 'Enter' && (event.altKey || event.metaKey),
          })
        }
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setMenuOpen(false)
        setTrigger(null)
        return
      }
    }
    onKeyDownExtra?.(event)
    if (event.defaultPrevented) return

    handleComposerReactKeyDown(event, {
      canSend: !submitDisabled && !stopVisible,
      stopVisible,
      canQueue: Boolean(draft.text.trim()),
      onSend: () => onSubmit?.(),
      onQueue: () => (onQueue ?? onSubmit)?.(),
      getValue: () => draft.text,
      setValue: (next, cursor) => {
        onDraftChange(setComposerText(draft, next))
        requestAnimationFrame(() => {
          const el = textareaRef.current
          if (!el) return
          el.selectionStart = cursor
          el.selectionEnd = cursor
        })
      },
      getTextarea: () => textareaRef.current,
    })
  }

  return (
    <div className={styles.stack} data-composer-root>
      <ComposerStageDock
        openSlot={stageSlot}
        onOpenSlotChange={setStageSlot}
        onStageOpen={() => setUsageOpen(false)}
      />
      <ContextUsageCard
        assembly={latestContextAssembly}
        open={usageOpen}
        detailed={usageDetailed}
        metrics={usageMetrics}
        onClose={() => setUsageOpen(false)}
        onToggleDetailed={() => setUsageDetailed((value) => !value)}
      />
      <div ref={composerRef} className={styles.inputComposer}>
        <AttachmentChips
          attachments={draft.attachments}
          invokedSkillLabel={invokedSkillLabel}
          onRemove={(attachmentId) =>
            onDraftChange(removeAttachment(draft, attachmentId))}
          onClearSkill={() => onDraftChange({ ...draft, invokedSkillId: undefined })}
        />
        <div className={styles.composerBody}>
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
            onChange={(event) => {
              const next = setComposerText(draft, event.target.value)
              onDraftChange(next)
              requestAnimationFrame(syncTrigger)
            }}
            onKeyDown={handleKeyDown}
            onKeyUp={syncTrigger}
            onClick={syncTrigger}
            placeholder={placeholder}
            rows={1}
            disabled={disabled}
          />
        </div>
        <ComposerControlBar
          chatMode={chatMode}
          onChatModeChange={onChatModeChange}
          submitDisabled={submitDisabled}
          stopVisible={stopVisible}
          onStop={onStop}
          voice={voice}
          usageMetrics={usageMetrics}
          usageOpen={usageOpen}
          onUsageToggle={() => {
            setStageSlot(null)
            setUsageOpen((value) => !value)
          }}
          routeVisible={routeVisible}
          routeDisabled={routeDisabled}
          routeBusy={routeBusy}
          routeTitle={routeTitle}
          onRoute={onRoute}
        />
      </div>
    </div>
  )
}

export { draftHasContent }
