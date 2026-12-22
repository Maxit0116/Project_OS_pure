import { useMemo } from 'react'
import { MonitorSmartphone, ShieldAlert } from 'lucide-react'
import { DESKDIVE_MCP_SERVER_ID, type McpServerConfig } from '@contracts/index'
import { useI18n } from '../../i18n'
import {
  assessDeskDiveReadiness,
  type AssessDeskDiveReadinessInput,
} from '../../../../services/desktop-computer-use-service.js'
import Button from '../ui/Button'
import styles from './DeskDiveOnboardingCard.module.css'

export interface DeskDiveOnboardingCardProps {
  mcpServers: McpServerConfig[]
  platform?: string
  deskDiveInstalled?: boolean
  onAddMcp?: () => void
  onOpenSystemSettings?: () => void
}

/**
 * Onboarding / status card when DeskDive install, MCP, or macOS permissions
 * are missing — replaces a raw computer-use error in Settings → Voice.
 */
export default function DeskDiveOnboardingCard({
  mcpServers,
  platform = typeof navigator !== 'undefined' ? navigator.platform : 'unknown',
  deskDiveInstalled,
  onAddMcp,
  onOpenSystemSettings,
}: DeskDiveOnboardingCardProps) {
  const { ts } = useI18n()
  const readiness = useMemo(() => {
    const normalizedPlatform: NodeJS.Platform =
      /mac/i.test(platform) || platform === 'darwin'
        ? 'darwin'
        : /win/i.test(platform)
          ? 'win32'
          : 'linux'
    const input: AssessDeskDiveReadinessInput = {
      mcpServers,
      mcpServerId: DESKDIVE_MCP_SERVER_ID,
      platform: normalizedPlatform,
      ...(typeof deskDiveInstalled === 'boolean' ? { deskDiveInstalled } : {}),
    }
    return assessDeskDiveReadiness(input)
  }, [mcpServers, platform, deskDiveInstalled])

  if (readiness.ready && readiness.permissionsLikelyOk) {
    return null
  }

  return (
    <aside
      className={styles.card}
      data-deskdive-onboarding=""
      aria-label={ts('voiceAssistant.deskdiveOnboardingTitle')}
    >
      <header className={styles.header}>
        <MonitorSmartphone size={16} aria-hidden />
        <div className={styles.headerText}>
          <h3 className={styles.title}>{ts('voiceAssistant.deskdiveOnboardingTitle')}</h3>
          <p className={styles.message}>{readiness.message}</p>
        </div>
      </header>

      <ul className={styles.statusList}>
        <li data-ok={readiness.deskDiveInstalled ? 'true' : 'false'}>
          {readiness.deskDiveInstalled
            ? ts('voiceAssistant.deskdiveInstalled')
            : ts('voiceAssistant.deskdiveMissing')}
        </li>
        <li data-ok={readiness.mcpConfigured ? 'true' : 'false'}>
          {readiness.mcpConfigured
            ? ts('voiceAssistant.deskdiveMcpReady')
            : ts('voiceAssistant.deskdiveMcpMissing')}
        </li>
      </ul>

      {!readiness.permissionsLikelyOk && readiness.platform === 'darwin' ? (
        <div className={styles.permissionBlock}>
          <ShieldAlert size={14} aria-hidden />
          <div>
            <p>{readiness.screenRecordingGuidance}</p>
            <p>{readiness.accessibilityGuidance}</p>
          </div>
        </div>
      ) : null}

      <ol className={styles.steps}>
        {readiness.steps.map((step) => (
          <li key={step.id}>
            <strong>{step.title}</strong>
            <span>{step.detail}</span>
          </li>
        ))}
      </ol>

      <div className={styles.actions}>
        {!readiness.mcpConfigured && onAddMcp ? (
          <Button variant="secondary" size="sm" onClick={onAddMcp}>
            {ts('voiceAssistant.addDeskdiveMcp')}
          </Button>
        ) : null}
        {readiness.platform === 'darwin' && onOpenSystemSettings ? (
          <Button variant="ghost" size="sm" onClick={onOpenSystemSettings}>
            {ts('voiceAssistant.openMacPrivacySettings')}
          </Button>
        ) : null}
      </div>
    </aside>
  )
}
