/**
 * DEV-ONLY navigation and guidance for the Session Graph sample.
 * Delete with `sample/` before shipping.
 */
import { useState } from 'react'
import { CircleHelp, SkipForward, X } from 'lucide-react'
import { useI18n } from '../../../i18n'
import { useChatSessionStore } from '../../../state/chatSessionStore'
import { SAMPLE_GRAPH, SAMPLE_SESSION } from './sessionGraphSampleData'
import { SAMPLE_DEMO_STEPS, useSessionGraphSampleStore } from './sessionGraphSampleStore'
import styles from './SessionGraphSampleGuide.module.css'

interface Props {
  focus: string | null
  activeGraphId: string
  onNavigate: (target: string | null) => void
}

const SHORTCUTS = [
  { key: 'roots', id: null },
  { key: 'main', id: SAMPLE_SESSION.checkout },
  { key: 'payment', id: SAMPLE_SESSION.payment },
  { key: 'callbacks', id: SAMPLE_SESSION.pay500 },
  { key: 'invoices', id: SAMPLE_SESSION.invoice },
  { key: 'deep', id: SAMPLE_SESSION.payFix },
] as const

export default function SessionGraphSampleGuide({ focus, activeGraphId, onNavigate }: Props) {
  const { ts } = useI18n()
  const [helpOpen, setHelpOpen] = useState(false)
  const [error, setError] = useState(false)
  const heads = useChatSessionStore((s) => s.heads)
  const scenario = useSessionGraphSampleStore((s) => s.scenario)
  const demoStep = useSessionGraphSampleStore((s) => s.demoStep)
  const advanceDemo = useSessionGraphSampleStore((s) => s.advanceDemo)
  const label = (key: string, params?: Record<string, string | number>) =>
    ts(`chat.sessionGraph.sample.guide.${key}`, params)

  return (
    <div className={styles.root} data-nested-panel="" data-session-graph-sample-guide="">
      {helpOpen ? (
        <section className={styles.help} aria-label={label('title')}>
          <div className={styles.helpHead}>
            <strong>{label('title')}</strong>
            <button
              type="button"
              className={styles.icon}
              onClick={() => setHelpOpen(false)}
              aria-label={label('close')}
              title={label('close')}
            >
              <X size={14} aria-hidden />
            </button>
          </div>
          <ol className={styles.steps}>
            {['read', 'enter', 'create', 'edit', 'find'].map((step) => (
              <li key={step}>{label(step)}</li>
            ))}
          </ol>
        </section>
      ) : null}
      <nav className={styles.nav} aria-label={label('navigation')}>
        <span className={styles.caption}>{label('navigation')}</span>
        {SHORTCUTS.map((shortcut) => {
          const available = shortcut.id === null
            ? heads.some((head) => head.graphId === SAMPLE_GRAPH.checkout && !head.isArchived && head.classification !== 'misc')
            : heads.some((head) =>
                head.id === shortcut.id &&
                head.graphId === SAMPLE_GRAPH.checkout &&
                !head.isArchived &&
                head.classification !== 'misc')
          const active = activeGraphId === SAMPLE_GRAPH.checkout && focus === shortcut.id
          return (
            <button
              key={shortcut.key}
              type="button"
              className={`${styles.button} ${active ? styles.active : ''}`}
              aria-current={active ? 'location' : undefined}
              disabled={!available}
              onClick={() => onNavigate(shortcut.id)}
            >
              {label(shortcut.key)}
            </button>
          )
        })}
      </nav>
      <div className={styles.actions}>
        {scenario === 'live' ? (
          <>
            <span className={styles.progress} role="status">
              {error ? label('demoError') : label(`demo${demoStep}`)}
            </span>
            <button
              type="button"
              className={styles.button}
              disabled={demoStep >= SAMPLE_DEMO_STEPS.length}
              onClick={() => {
                setError(false)
                void advanceDemo().catch(() => setError(true))
              }}
            >
              <SkipForward size={14} aria-hidden />
              {label('advance', { step: demoStep, total: SAMPLE_DEMO_STEPS.length })}
            </button>
          </>
        ) : null}
        <button
          type="button"
          className={styles.button}
          aria-expanded={helpOpen}
          onClick={() => setHelpOpen((value) => !value)}
        >
          <CircleHelp size={14} aria-hidden />
          {label('title')}
        </button>
      </div>
    </div>
  )
}
