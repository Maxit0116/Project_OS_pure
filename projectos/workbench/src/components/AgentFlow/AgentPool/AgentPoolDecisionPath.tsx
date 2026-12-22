import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { CircleAlert, Flag } from 'lucide-react'
import { useI18n } from '../../../i18n'
import { currentDecisionFocus, type CurrentDecisionFocus } from './decisionPath'
import { decisionTitle, type Translate } from './decisionLabels'
import type { AgentDecisionTree } from './projectAgentPoolDecisions'
import styles from './AgentPoolDecisionPath.module.css'

interface Props {
  tree: AgentDecisionTree | null | undefined
  currentAction: string
  live?: boolean
}

const BURST_MS = 400
const SLIDE_MS = 200

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function focusCopy(focus: CurrentDecisionFocus, ts: Translate): {
  scale: string
  kind: string | null
  title: string
  status: string | null
} {
  const scale = ts(`agentFlow.pool.decision.scale.${focus.scale}`)
  if (focus.kind === 'waiting' || !focus.decision) {
    return {
      scale,
      kind: null,
      title: ts(`agentFlow.pool.decision.waiting.${focus.scale}`),
      status: ts('agentFlow.pool.decision.status.pending'),
    }
  }
  const kindLabel = ts(`agentFlow.pool.decision.kind.${focus.decision.kind}`)
  const showKind = kindLabel !== scale
  const status =
    focus.decision.status === 'pending' ||
    focus.decision.status === 'failed' ||
    focus.decision.status === 'unverified'
      ? ts(`agentFlow.pool.decision.status.${focus.decision.status}`)
      : focus.decision.kind === 'policy'
        ? ts(
            `agentFlow.pool.decision.policy.${String(focus.decision.titleParams?.decision ?? 'ask')}`,
          )
        : null
  return {
    scale,
    kind: showKind ? kindLabel : null,
    title: decisionTitle(focus.decision, ts),
    status,
  }
}

function DecisionStack({
  focus,
  ts,
}: {
  focus: CurrentDecisionFocus
  ts: Translate
}) {
  const copy = focusCopy(focus, ts)
  const decision = focus.decision
  return (
    <span
      className={styles.stack}
      data-scale={focus.scale}
      data-kind={focus.kind}
      data-decision-kind={focus.decisionKind ?? undefined}
      data-status={decision?.status ?? (focus.kind === 'waiting' ? 'pending' : undefined)}
      data-key={decision?.importance.key ? 'true' : undefined}
      title={copy.title}
    >
      <span className={styles.primary} data-layer="primary">
        {decision?.status === 'failed' ? (
          <CircleAlert size={11} className={styles.failIcon} aria-hidden />
        ) : null}
        {decision?.importance.key ? (
          <Flag size={10} className={styles.keyIcon} aria-hidden />
        ) : null}
        <span className={styles.title}>{copy.title}</span>
      </span>
      <span className={styles.meta} data-layer="meta">
        <span className={styles.scale}>{copy.scale}</span>
        {copy.kind ? <span className={styles.type}>{copy.kind}</span> : null}
        {copy.status ? (
          <span className={styles.status} data-status={decision?.status ?? 'pending'}>
            {copy.status}
          </span>
        ) : null}
        {focus.total > 0 ? (
          <span className={styles.total} title={ts('agentFlow.pool.decision.summaryDecisions')}>
            {focus.total}
          </span>
        ) : null}
      </span>
    </span>
  )
}

function EmptyStack({
  currentAction,
  ts,
}: {
  currentAction: string
  ts: Translate
}) {
  return (
    <span className={styles.stack} data-empty="true">
      <span className={styles.primary} data-layer="primary">
        <span className={styles.title} title={currentAction}>
          {currentAction}
        </span>
      </span>
      <span className={styles.meta} data-layer="meta">
        <span className={styles.emptyLabel}>{ts('agentFlow.pool.decision.pathEmpty')}</span>
      </span>
    </span>
  )
}

function AgentPoolDecisionPath({ tree, currentAction, live = false }: Props) {
  const { ts } = useI18n()
  const focus = useMemo(
    () => (tree && tree.decisions.length > 0 ? currentDecisionFocus(tree, { live }) : null),
    [tree, live],
  )
  const [visible, setVisible] = useState<CurrentDecisionFocus | null>(focus)
  const [outgoing, setOutgoing] = useState<CurrentDecisionFocus | null>(null)
  const visibleRef = useRef(visible)
  const lastChangeAt = useRef(0)
  visibleRef.current = visible

  useEffect(() => {
    const current = visibleRef.current
    if (!focus) {
      setVisible(null)
      setOutgoing(null)
      return
    }
    if (!current || current.id === focus.id) {
      setVisible(focus)
      return
    }

    const now = Date.now()
    const burst = now - lastChangeAt.current < BURST_MS
    lastChangeAt.current = now
    if (burst || prefersReducedMotion()) {
      setOutgoing(null)
      setVisible(focus)
      return
    }

    setOutgoing(current)
    setVisible(focus)
    const timer = window.setTimeout(() => setOutgoing(null), SLIDE_MS)
    return () => window.clearTimeout(timer)
  }, [focus])

  const shown =
    visible && focus && visible.id === focus.id ? focus : (visible ?? focus)
  if (!focus || !shown) {
    return (
      <div className={styles.path} data-empty="true">
        <EmptyStack currentAction={currentAction} ts={ts} />
      </div>
    )
  }

  const copy = focusCopy(shown, ts)
  const aria = [copy.title, copy.scale, copy.kind, copy.status].filter(Boolean).join(', ')

  return (
    <div
      className={styles.path}
      role="status"
      aria-live="polite"
      aria-label={ts('agentFlow.pool.decision.currentAria', { decision: aria })}
      data-decision-id={shown.id}
    >
      <span className={styles.viewport}>
        {outgoing ? (
          <span className={styles.slide} data-phase="out" aria-hidden>
            <DecisionStack focus={outgoing} ts={ts} />
          </span>
        ) : null}
        <span
          key={shown.id}
          className={styles.slide}
          data-phase={outgoing ? 'in' : 'idle'}
        >
          <DecisionStack focus={shown} ts={ts} />
        </span>
      </span>
    </div>
  )
}

export default memo(AgentPoolDecisionPath)
