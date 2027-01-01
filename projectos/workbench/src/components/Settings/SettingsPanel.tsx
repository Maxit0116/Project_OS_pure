import { ModelIcon, McpIcon } from '../ui/iconRegistry'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  Bot,
  Crosshair,
  FileText,
  Languages,
  Mic,
  Palette,
  KeyRound,
  Search,
  Settings2,
  ShieldCheck,
  Waypoints,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import GithubIcon from '../ui/GithubIcon'
import Button from '../ui/Button'
import EmptyState from '../ui/EmptyState'
import { useI18n } from '../../i18n'
import { useWorkbenchStore } from '../../state/workbenchStore'
import AgentProfilesSection from './AgentProfilesSection'
import CodeGraphSettingsSection from './CodeGraphSettingsSection'
import ConnectorCredentialsSection from './ConnectorCredentialsSection'
import GeneralSettingsSection from './GeneralSettingsSection'
import HarnessSettingsSection from './HarnessSettingsSection'
import LanguageSettingsSection from './LanguageSettingsSection'
import McpServersSection from './McpServersSection'
import ModelProfilesSection from './ModelProfilesSection'
import NotificationSettingsSection from './NotificationSettingsSection'
import ProjectDescriptionSection from './ProjectDescriptionSection'
import SettingsNavRow from './SettingsNavRow'
import SpatialPinSettingsSection from './SpatialPinSettingsSection'
import TeamGithubSection from './TeamGithubSection'
import VerificationSettingsSection from './VerificationSettingsSection'
import ThemeSettingsSection from './ThemeSettingsSection'
import VoiceSettingsSection from './VoiceSettingsSection'
import GraphOverlayHeaderTitle from '../GraphOverlay/GraphOverlayHeaderTitle'
import headerStyles from '../GraphOverlay/graphOverlayHeader.module.css'
import styles from './SettingsPanel.module.css'

export type SettingsView =
  | 'language'
  | 'theme'
  | 'notifications'
  | 'general'
  | 'voice'
  | 'project'
  | 'models'
  | 'agents'
  | 'mcp'
  | 'teamGithub'
  | 'connectorCredentials'
  | 'spatialPin'
  | 'harness'
  | 'verification'
  | 'codeGraph'

const SETTINGS_VIEWS = new Set<string>([
  'language',
  'theme',
  'notifications',
  'general',
  'voice',
  'project',
  'models',
  'agents',
  'mcp',
  'teamGithub',
  'connectorCredentials',
  'spatialPin',
  'harness',
  'verification',
  'codeGraph',
])

const DEFAULT_VIEW: SettingsView = 'project'

interface NavItem {
  id: SettingsView
  labelKey: string
  icon: LucideIcon
}

interface NavGroup {
  id: string
  labelKey: string
  items: NavItem[]
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'preferences',
    labelKey: 'settings.navGroups.preferences',
    items: [
      { id: 'project', labelKey: 'settings.projectDescriptionTitle', icon: FileText },
      { id: 'general', labelKey: 'settings.tabs.general', icon: Settings2 },
      { id: 'voice', labelKey: 'settings.tabs.voice', icon: Mic },
      { id: 'language', labelKey: 'settings.language', icon: Languages },
      { id: 'theme', labelKey: 'settings.theme', icon: Palette },
      { id: 'notifications', labelKey: 'settings.tabs.notifications', icon: Bell },
    ],
  },
  {
    id: 'intelligence',
    labelKey: 'settings.navGroups.intelligence',
    items: [
      { id: 'models', labelKey: 'settings.tabs.models', icon: ModelIcon },
      { id: 'agents', labelKey: 'settings.tabs.agents', icon: Bot },
      { id: 'mcp', labelKey: 'settings.tabs.mcp', icon: McpIcon },
      { id: 'verification', labelKey: 'settings.tabs.verification', icon: ShieldCheck },
      { id: 'codeGraph', labelKey: 'settings.tabs.codeGraph', icon: Waypoints },
    ],
  },
  {
    id: 'connections',
    labelKey: 'settings.navGroups.connections',
    items: [
      { id: 'teamGithub', labelKey: 'settings.tabs.teamGithub', icon: GithubIcon },
      {
        id: 'connectorCredentials',
        labelKey: 'settings.tabs.connectorCredentials',
        icon: KeyRound,
      },
      { id: 'spatialPin', labelKey: 'settings.tabs.spatialPin', icon: Crosshair },
      { id: 'harness', labelKey: 'settings.tabs.harness', icon: Wrench },
    ],
  },
]

function resolveView(candidate: string | null | undefined): SettingsView {
  if (candidate && SETTINGS_VIEWS.has(candidate)) return candidate as SettingsView
  return DEFAULT_VIEW
}

/** Pure render mode for tests — never blank-black when open without settings. */
export function settingsPanelRenderMode(
  open: boolean,
  settings: unknown,
): 'closed' | 'fallback' | 'ready' {
  if (!open) return 'closed'
  if (!settings) return 'fallback'
  return 'ready'
}

/**
 * Settings workspace — mounted as an ephemeral CenterPanel tab.
 * Close lives on the tab strip; ESC must not dismiss this surface.
 */
export default function SettingsPanel() {
  const open = useWorkbenchStore((s) => s.settingsOpen)
  const settings = useWorkbenchStore((s) => s.settings)
  const settingsFocusView = useWorkbenchStore((s) => s.settingsFocusView)
  const clearSettingsFocusView = useWorkbenchStore((s) => s.clearSettingsFocusView)
  const loadSettings = useWorkbenchStore((s) => s.loadSettings)
  const { ts } = useI18n()

  const [view, setView] = useState<SettingsView>(DEFAULT_VIEW)
  const [query, setQuery] = useState('')
  const [retrying, setRetrying] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setRetrying(false)
      return
    }
    if (settingsFocusView) {
      setView(resolveView(settingsFocusView))
      clearSettingsFocusView()
    }
  }, [open, settingsFocusView, clearSettingsFocusView])

  useEffect(() => {
    if (!open || settings) return
    void loadSettings()
  }, [open, settings, loadSettings])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      const isFind =
        (event.key === 'f' || event.key === 'F') &&
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey
      if (!isFind) return
      event.preventDefault()
      searchRef.current?.focus()
      searchRef.current?.select()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const normalizedQuery = query.trim().toLowerCase()

  const filteredGroups = useMemo(() => {
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (!normalizedQuery) return true
        const label = ts(item.labelKey).toLowerCase()
        return label.includes(normalizedQuery)
      }),
    })).filter((group) => group.items.length > 0)
  }, [normalizedQuery, ts])

  const activeLabel = useMemo(() => {
    for (const group of NAV_GROUPS) {
      const hit = group.items.find((item) => item.id === view)
      if (hit) return ts(hit.labelKey)
    }
    return ts('settings.title')
  }, [view, ts])

  const mode = settingsPanelRenderMode(open, settings)
  if (mode === 'closed') return null

  if (mode === 'fallback') {
    return (
      <div
        className={`${styles.shell} ${styles.embeddedSurface}`}
        role="region"
        aria-label={ts('settings.title')}
        data-settings-overlay=""
        data-settings-fallback=""
        data-prompt-surface="settings"
      >
        <div className={styles.detail} style={{ width: '100%' }}>
          <EmptyState
            icon={<Settings2 size={20} strokeWidth={1.75} aria-hidden />}
            title={
              retrying ? ts('settings.loadingTitle') : ts('settings.unavailableTitle')
            }
            description={
              retrying
                ? ts('settings.loadingDesc')
                : ts('settings.unavailableDesc')
            }
            action={
              <Button
                type="button"
                variant="secondary"
                disabled={retrying}
                onClick={() => {
                  setRetrying(true)
                  void loadSettings().finally(() => setRetrying(false))
                }}
              >
                {ts('settings.retry')}
              </Button>
            }
          />
        </div>
      </div>
    )
  }

  return (
    <div
      className={`${styles.shell} ${styles.embeddedSurface}`}
      role="region"
      aria-label={ts('settings.title')}
      data-settings-overlay=""
      data-prompt-surface="settings"
    >
      <aside className={styles.sidebar}>
        <div className={styles.sidebarHeader}>
          <h2 className={styles.sidebarTitle}>{ts('settings.title')}</h2>
        </div>
        <label className={styles.searchField}>
          <Search size={14} strokeWidth={1.75} className={styles.searchIcon} aria-hidden />
          <input
            ref={searchRef}
            type="search"
            className={styles.searchInput}
            value={query}
            placeholder={ts('settings.searchPlaceholder')}
            aria-label={ts('settings.searchAria')}
            onChange={(event) => setQuery(event.target.value)}
          />
          <kbd className={styles.searchHint}>
            {typeof navigator !== 'undefined' && /mac/i.test(navigator.platform)
              ? ts('settings.searchShortcutMac')
              : ts('settings.searchShortcutWin')}
          </kbd>
        </label>
        <nav className={styles.nav} aria-label={ts('settings.title')}>
          {filteredGroups.length === 0 ? (
            <p className={styles.navEmpty}>{ts('settings.searchEmpty')}</p>
          ) : (
            filteredGroups.map((group) => (
              <div key={group.id} className={styles.navGroup}>
                <div className={styles.navGroupLabel}>{ts(group.labelKey)}</div>
                {group.items.map((item) => (
                  <SettingsNavRow
                    key={item.id}
                    label={ts(item.labelKey)}
                    icon={item.icon}
                    active={view === item.id}
                    onClick={() => setView(item.id)}
                  />
                ))}
              </div>
            ))
          )}
        </nav>
      </aside>

      <div className={styles.detail}>
        <header
          className={`${headerStyles.chrome} ${styles.detailHeader}`}
          data-graph-overlay-chrome=""
        >
          <GraphOverlayHeaderTitle label={activeLabel}>
            <h2 className={styles.detailTitle}>{activeLabel}</h2>
          </GraphOverlayHeaderTitle>
        </header>
        <div className={styles.detailBody}>
          {view === 'project' && <ProjectDescriptionSection />}
          {view === 'general' && <GeneralSettingsSection />}
          {view === 'voice' && <VoiceSettingsSection />}
          {view === 'language' && <LanguageSettingsSection />}
          {view === 'theme' && <ThemeSettingsSection />}
          {view === 'notifications' && <NotificationSettingsSection />}
          {view === 'models' && <ModelProfilesSection />}
          {view === 'agents' && <AgentProfilesSection />}
          {view === 'mcp' && <McpServersSection />}
          {view === 'teamGithub' && <TeamGithubSection />}
          {view === 'connectorCredentials' && <ConnectorCredentialsSection />}
          {view === 'spatialPin' && <SpatialPinSettingsSection />}
          {view === 'harness' && <HarnessSettingsSection />}
          {view === 'verification' && <VerificationSettingsSection />}
          {view === 'codeGraph' && <CodeGraphSettingsSection />}
        </div>
      </div>
    </div>
  )
}
