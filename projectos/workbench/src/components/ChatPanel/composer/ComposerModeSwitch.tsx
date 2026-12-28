import { useEffect, useRef, useState } from 'react'
import {
  ListTree,
  MessageCircle,
  Sparkles,
  SquarePen,
  type LucideIcon,
} from 'lucide-react'
import type {
  AgentDefinition,
  AskSubMode,
  CanonicalChatMode,
  ComposerPin,
} from '@contracts/index'
import { normalizeChatSessionMode } from '@contracts/index'
import { useI18n } from '../../../i18n'
import { GlassLens } from '../../Glass'
import Chip from '../../ui/Chip'
import AgentPicker from '../../AgentWorkforce/AgentPicker'
import { openMarketplaceTalentLibrary } from '../../Marketplace/openMarketplaceTalentLibrary'
import {
  CHAT_MODE_VISUALS,
  CYCLE_CHAT_MODES,
  type ChatModeVisual,
} from './chatModeVisuals'
import styles from './ComposerControlBar.module.css'

export type ComposerModeSwitchMode = CanonicalChatMode

type ModeFlyout = 'agent' | null

const PROTOCOL_PINS: ReadonlyArray<{
  pin: ComposerPin
  icon: LucideIcon
  toneClass: 'pinAuto' | 'pinAnswer' | 'pinPlan' | 'pinBuild'
  labelKey: 'chat.composerPin.auto' | 'chat.composerPin.answer' | 'chat.composerPin.plan' | 'chat.composerPin.build'
}> = [
  { pin: 'auto', icon: Sparkles, toneClass: 'pinAuto', labelKey: 'chat.composerPin.auto' },
  { pin: 'answer', icon: MessageCircle, toneClass: 'pinAnswer', labelKey: 'chat.composerPin.answer' },
  { pin: 'plan', icon: ListTree, toneClass: 'pinPlan', labelKey: 'chat.composerPin.plan' },
  { pin: 'build', icon: SquarePen, toneClass: 'pinBuild', labelKey: 'chat.composerPin.build' },
]

export interface ComposerModeSwitchProps {
  mode: string
  agentDefinitionId?: string | null
  agentDisplayName?: string | null
  /** When true, chip shows Create Agent label (Chat only). */
  createAgentActive?: boolean
  /** Modes listed in the primary menu. Defaults to Agent / DeepTalk / Debug. */
  modes?: readonly ComposerModeSwitchMode[]
  /** @deprecated Anchored removed — ignored. */
  includeAnchored?: boolean
  /** @deprecated Ask sub-mode removed — DeepTalk is a primary stance. */
  askSubMode?: string
  /** Agent protocol pin (Auto / Answer / Plan / Build). Shown in Agent flyout rail when handlers set. */
  composerPin?: ComposerPin
  onComposerPinChange?: (pin: ComposerPin) => void
  /** Agent flyout: Create Agent row. Default false for capture surfaces. */
  showCreateAgent?: boolean
  /** Agent flyout: Export pack action. */
  showExportAgent?: boolean
  agents: AgentDefinition[]
  agentsLoading?: boolean
  /** Called when the agent flyout opens so the host can load workforce agents. */
  onAgentFlyoutOpen?: () => void
  onModeChange: (mode: ComposerModeSwitchMode) => void
  /** @deprecated no-op kept for call-site compatibility */
  onAskSubModeChange?: (subMode: AskSubMode) => void
  onSelectGeneralAgent: () => void
  onSelectAgent: (definitionId: string, displayName: string | null) => void
  onCreateAgent?: () => void
  onExportAgent?: (definitionId: string) => void
  /** Compact chip for overlay / capture footers. */
  compact?: boolean
  className?: string
  chipClassName?: string
  disabled?: boolean
}

const DEFAULT_MODES: readonly ComposerModeSwitchMode[] = CYCLE_CHAT_MODES

function visualFor(mode: string): ChatModeVisual {
  const canonical = normalizeChatSessionMode(mode)
  return CHAT_MODE_VISUALS[canonical]
}

function modeLabelKey(mode: ComposerModeSwitchMode): string {
  if (mode === 'change') return 'chat.changeMode'
  if (mode === 'deeptalk') return 'chat.deeptalkMode'
  return 'chat.debugMode'
}

export default function ComposerModeSwitch({
  mode,
  agentDefinitionId = null,
  agentDisplayName = null,
  createAgentActive = false,
  modes,
  composerPin = 'auto',
  onComposerPinChange,
  showCreateAgent = false,
  showExportAgent = false,
  agents,
  agentsLoading = false,
  onAgentFlyoutOpen,
  onModeChange,
  onSelectGeneralAgent,
  onSelectAgent,
  onCreateAgent,
  onExportAgent,
  compact = false,
  className,
  chipClassName,
  disabled = false,
}: ComposerModeSwitchProps) {
  const { ts } = useI18n()
  const [open, setOpen] = useState(false)
  const [modeFlyout, setModeFlyout] = useState<ModeFlyout>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  const menuModes = modes ?? DEFAULT_MODES
  const canonicalMode = normalizeChatSessionMode(mode)
  const showPinRail = typeof onComposerPinChange === 'function'

  useEffect(() => {
    if (!open) return
    const handleClick = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false)
        setModeFlyout(null)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [open])

  useEffect(() => {
    if (modeFlyout === 'agent') onAgentFlyoutOpen?.()
  }, [modeFlyout, onAgentFlyoutOpen])

  const currentVisual = visualFor(canonicalMode)
  const CurrentModeIcon = currentVisual.icon

  const modeChipLabel = (() => {
    if (createAgentActive) return ts('workforce.createAgentMode')
    if (canonicalMode === 'change' && agentDefinitionId && agentDisplayName) {
      return ts('workforce.agentChipSuffix', { name: agentDisplayName })
    }
    if (canonicalMode === 'change' && agentDefinitionId) {
      return ts('workforce.agentChipSuffix', {
        name: agentDefinitionId.slice(0, 8),
      })
    }
    if (canonicalMode === 'change' && showPinRail && composerPin !== 'auto') {
      return `${ts('chat.changeMode')} · ${ts(`chat.composerPin.${composerPin}` as 'chat.composerPin.answer')}`
    }
    return ts(modeLabelKey(canonicalMode) as 'chat.changeMode')
  })()

  const selectPin = (pin: ComposerPin) => {
    onComposerPinChange?.(pin)
    onModeChange('change')
  }

  return (
    <div
      className={`${styles.menuWrap}${className ? ` ${className}` : ''}`}
      ref={wrapRef}
    >
      <Chip
        active={open}
        className={`${styles.chipTruncate} ${styles.chipMode} ${styles[currentVisual.toneClass]}${
          chipClassName ? ` ${chipClassName}` : ''
        }`}
        aria-expanded={open}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => {
          if (disabled) return
          setOpen((current) => !current)
          setModeFlyout(null)
        }}
      >
        <CurrentModeIcon
          size={compact ? 14 : 14}
          strokeWidth={1.75}
          className={styles.chipModeIcon}
          aria-hidden
        />
        <span className={styles.chipModeLabel}>{modeChipLabel}</span>
        <span aria-hidden>▾</span>
      </Chip>
      {open ? (
        <div className={styles.dropdownAnchor}>
          <div
            className={styles.modeMenuRow}
            onMouseLeave={() => setModeFlyout(null)}
          >
            <GlassLens
              radius={16}
              tint="overlay"
              className={`${styles.dropdown} ${styles.dropdownModes} glass-overlay-enter`}
            >
              {menuModes.map((item) => {
                const visual = visualFor(item)
                const ModeIcon = visual.icon
                const isActive = item === canonicalMode && !createAgentActive
                const isAgentRow = item === 'change'
                return (
                  <button
                    key={item}
                    type="button"
                    className={`${styles.menuItem} ${styles.modeMenuItem} ${
                      isActive ? styles.modeMenuItemActive : ''
                    }`}
                    onClick={() => {
                      if (isAgentRow) {
                        setModeFlyout('agent')
                        return
                      }
                      onModeChange(item)
                      setOpen(false)
                      setModeFlyout(null)
                    }}
                    onMouseEnter={() => {
                      if (isAgentRow) setModeFlyout('agent')
                      else setModeFlyout(null)
                    }}
                  >
                    <ModeIcon
                      size={16}
                      strokeWidth={1.75}
                      className={styles.modeIcon}
                      aria-hidden
                    />
                    <span className={styles.modeLabel}>
                      {ts(modeLabelKey(item) as 'chat.changeMode')}
                    </span>
                    {isAgentRow ? (
                      <span className={styles.submenuChevron}>›</span>
                    ) : null}
                  </button>
                )
              })}
            </GlassLens>
            {modeFlyout === 'agent' ? (
              <div
                className={`${styles.agentFlyoutHost}${
                  showPinRail ? '' : ` ${styles.agentFlyoutHostPlain}`
                }`}
                onMouseEnter={() => setModeFlyout('agent')}
              >
                <GlassLens
                  radius={16}
                  tint="overlay"
                  className={`${styles.dropdown} ${styles.agentFlyout} glass-overlay-enter`}
                >
                  <div className={styles.agentFlyoutDual}>
                    {showPinRail ? (
                      <div
                        className={styles.pinRail}
                        role="group"
                        aria-label={ts('chat.composerPinLabel')}
                      >
                        {PROTOCOL_PINS.map((item) => {
                          const PinIcon = item.icon
                          const active = composerPin === item.pin
                          return (
                            <button
                              key={item.pin}
                              type="button"
                              className={`${styles.pinRailBtn} ${styles[item.toneClass]}${
                                active ? ` ${styles.pinRailBtnActive}` : ''
                              }`}
                              aria-label={ts(item.labelKey)}
                              aria-pressed={active}
                              title={ts(item.labelKey)}
                              onClick={() => selectPin(item.pin)}
                            >
                              <PinIcon size={14} strokeWidth={1.75} aria-hidden />
                            </button>
                          )
                        })}
                      </div>
                    ) : null}
                    <div className={styles.agentFlyoutAgents}>
                      <AgentPicker
                        agents={agents}
                        selectedDefinitionId={agentDefinitionId}
                        loading={agentsLoading}
                        compact
                        showCreate={showCreateAgent && Boolean(onCreateAgent)}
                        onSelectGeneral={() => {
                          onSelectGeneralAgent()
                          onModeChange('change')
                          setOpen(false)
                          setModeFlyout(null)
                        }}
                        onSelectAgent={(definitionId) => {
                          const match = agents.find(
                            (a) => a.definitionId === definitionId,
                          )
                          onSelectAgent(
                            definitionId,
                            match?.config.displayName ?? null,
                          )
                          onModeChange('change')
                          setOpen(false)
                          setModeFlyout(null)
                        }}
                        onBrowseTalentLibrary={() => {
                          openMarketplaceTalentLibrary()
                          setOpen(false)
                          setModeFlyout(null)
                        }}
                        onCreateAgent={
                          showCreateAgent && onCreateAgent
                            ? () => {
                                onCreateAgent()
                                setOpen(false)
                                setModeFlyout(null)
                              }
                            : undefined
                        }
                        onExportAgent={
                          showExportAgent && onExportAgent
                            ? (definitionId) => {
                                onExportAgent(definitionId)
                              }
                            : undefined
                        }
                      />
                    </div>
                  </div>
                </GlassLens>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
