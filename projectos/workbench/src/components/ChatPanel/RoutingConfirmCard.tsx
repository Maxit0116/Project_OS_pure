import { useWorkbenchStore } from '../../state/workbenchStore'
import { useI18n } from '../../i18n'
import Button from '../ui/Button'
import toneStyles from './composer/chatModeTone.module.css'
import styles from './PromptRefinementCard.module.css'

/** Shown when Semantic Routing is ambiguous between Answer / Plan / Build. */
export default function RoutingConfirmCard() {
  const { ts } = useI18n()
  const pending = useWorkbenchStore((s) => s.pendingRoutingConfirm)
  const resolveRoutingConfirm = useWorkbenchStore((s) => s.resolveRoutingConfirm)
  const dismissRoutingConfirm = useWorkbenchStore((s) => s.dismissRoutingConfirm)

  if (!pending) return null

  return (
    <section
      className={`${styles.card} ${toneStyles.modeAgent}`}
      data-mode-tone="change"
      aria-label={ts('chat.routingConfirmTitle')}
    >
      <header className={styles.header}>
        <h3 className={styles.title}>{ts('chat.routingConfirmTitle')}</h3>
      </header>
      <p className={styles.explanation}>{ts('chat.routingConfirmBody')}</p>
      <p className={styles.section}>{pending.prompt.slice(0, 280)}</p>
      <div className={styles.actions}>
        <Button variant="secondary" onClick={() => void resolveRoutingConfirm('answer')}>
          {ts('chat.composerPin.answer')}
        </Button>
        <Button variant="secondary" onClick={() => void resolveRoutingConfirm('plan')}>
          {ts('chat.composerPin.plan')}
        </Button>
        <Button variant="mode" onClick={() => void resolveRoutingConfirm('build')}>
          {ts('chat.composerPin.build')}
        </Button>
        <Button variant="secondary" onClick={() => dismissRoutingConfirm()}>
          {ts('plan.suggestBannerDismiss')}
        </Button>
      </div>
    </section>
  )
}
