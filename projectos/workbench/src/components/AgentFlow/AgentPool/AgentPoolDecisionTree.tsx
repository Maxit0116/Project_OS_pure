import {
  memo,
  useCallback,
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleX,
  Compass,
  Flag,
  Wrench,
  Palette,
} from 'lucide-react'
import { useI18n } from '../../../i18n'
import {
  decisionDurationLabel,
  decisionOffsetLabel,
  decisionTitle,
  filesLabel,
  type Translate,
} from './decisionLabels'
import {
  flattenDecisionRows,
  type AgentDecisionTree,
  type DecisionEvidence,
  type DecisionScale,
  type PoolDecision,
} from './projectAgentPoolDecisions'
import styles from './AgentPoolDecisionTree.module.css'

interface Props {
  tree: AgentDecisionTree
}

const SCALE_ICON: Record<DecisionScale, typeof Compass> = {
  direction: Compass,
  design: Palette,
  implementation: Wrench,
}

function VerifyIcon({ verify }: { verify: 'passed' | 'failed' | 'skipped' }) {
  if (verify === 'passed') return <CircleCheck size={12} aria-hidden />
  if (verify === 'failed') return <CircleX size={12} aria-hidden />
  return <CircleDashed size={12} aria-hidden />
}

function EvidenceLine({ evidence, ts }: { evidence: DecisionEvidence; ts: Translate }) {
  const stat =
    evidence.kind === 'diff' && (evidence.additions != null || evidence.deletions != null)
      ? `+${evidence.additions ?? 0} −${evidence.deletions ?? 0}`
      : null
  return (
    <>
      <span className={styles.evidenceKind}>
        {ts(`agentFlow.pool.decision.evidence.${evidence.kind}`)}
      </span>
      <span className={styles.evidenceLabel} title={evidence.label}>
        {evidence.label}
      </span>
      {stat ? <span className={styles.evidenceStat}>{stat}</span> : null}
      <span className={styles.evidenceStatus} data-status={evidence.status}>
        {ts(`agentFlow.pool.decision.evidenceStatus.${evidence.status}`)}
      </span>
    </>
  )
}

function DecisionDetail({ decision, ts }: { decision: PoolDecision; ts: Translate }) {
  const duration = decisionDurationLabel(decision)
  return (
    <div className={styles.detail} data-decision-detail="">
      <dl className={styles.detailGrid}>
        <div>
          <dt>{ts('agentFlow.pool.decision.detail.origin')}</dt>
          <dd>
            <span className={styles.originTag} data-origin={decision.origin}>
              {ts(`agentFlow.pool.decision.origin.${decision.origin}`)}
            </span>{' '}
            <span className={styles.muted}>
              {ts(`agentFlow.pool.decision.detail.originNote.${decision.origin}`)}
            </span>
          </dd>
        </div>
        <div className={styles.wide}>
          <dt>{ts('agentFlow.pool.decision.detail.why')}</dt>
          <dd className={decision.why ? undefined : styles.muted}>
            {decision.why ?? ts('agentFlow.pool.decision.detail.noWhy')}
          </dd>
        </div>
        {decision.basis.length > 0 ? (
          <div className={styles.wide}>
            <dt>{ts('agentFlow.pool.decision.detail.basis')}</dt>
            <dd>
              <ul className={styles.list}>
                {decision.basis.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        {decision.criteria.length > 0 ? (
          <div className={styles.wide}>
            <dt>{ts('agentFlow.pool.decision.detail.criteria')}</dt>
            <dd>
              <ul className={styles.list}>
                {decision.criteria.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        {decision.alternatives.length > 0 ? (
          <div className={styles.wide}>
            <dt>{ts('agentFlow.pool.decision.detail.alternatives')}</dt>
            <dd>
              <ul className={styles.list}>
                {decision.alternatives.map((item) => (
                  <li key={item.option}>
                    {item.option}
                    {item.rejectedBecause ? (
                      <span className={styles.muted}> — {item.rejectedBecause}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        {decision.impact.length > 0 ? (
          <div className={styles.wide}>
            <dt>{ts('agentFlow.pool.decision.detail.impact')}</dt>
            <dd>
              <ul className={styles.list}>
                {decision.impact.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        <div className={styles.wide}>
          <dt>{ts('agentFlow.pool.decision.detail.evidence')}</dt>
          <dd>
            {decision.evidence.length === 0 ? (
              <span className={styles.muted}>
                {ts('agentFlow.pool.decision.detail.noEvidence')}
              </span>
            ) : (
              <ul className={styles.evidenceList}>
                {decision.evidence.map((item) => (
                  <li key={item.id} className={styles.evidenceItem}>
                    <EvidenceLine evidence={item} ts={ts} />
                  </li>
                ))}
              </ul>
            )}
          </dd>
        </div>
        {decision.importance.key ? (
          <div className={styles.wide}>
            <dt>{ts('agentFlow.pool.decision.detail.keyWhy')}</dt>
            <dd>
              <ul className={styles.reasonList}>
                {decision.importance.reasons.map((reason) => (
                  <li key={reason} className={styles.reasonChip}>
                    {ts(`agentFlow.pool.decision.keyReason.${reason}`)}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        <div className={styles.wide}>
          <dt>{ts('agentFlow.pool.decision.detail.timing')}</dt>
          <dd className={styles.muted}>
            {decisionOffsetLabel(decision.startMs)}
            {duration ? ` · ${duration}` : ''}
          </dd>
        </div>
      </dl>
    </div>
  )
}

function AgentPoolDecisionTree({ tree }: Props) {
  const { ts } = useI18n()
  const [toggled, setToggled] = useState<ReadonlySet<string>>(() => new Set())
  const [keyOnly, setKeyOnly] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const rows = useMemo(
    () => flattenDecisionRows(tree, { toggled, keyOnly }),
    [tree, toggled, keyOnly],
  )

  const toggle = useCallback((id: string) => {
    setToggled((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && selectedId) {
      event.stopPropagation()
      setSelectedId(null)
      return
    }
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-decision-row]'),
    )
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (current < 0) return
    const focused = buttons[current]!
    const id = focused.dataset.decisionRow ?? ''
    const row = rows.find((item) => item.type === 'decision' && item.id === id)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      buttons[
        event.key === 'ArrowDown' ? Math.min(buttons.length - 1, current + 1) : Math.max(0, current - 1)
      ]?.focus()
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      buttons[event.key === 'Home' ? 0 : buttons.length - 1]?.focus()
    } else if (row?.hasChildren && event.key === 'ArrowRight' && !row.expanded) {
      event.preventDefault()
      toggle(id)
    } else if (row?.hasChildren && event.key === 'ArrowLeft' && row.expanded) {
      event.preventDefault()
      toggle(id)
    }
  }

  const keyCount = tree.summary.key

  return (
    <div className={styles.tree} onKeyDown={onKeyDown}>
      <div className={styles.toolbar}>
        <button
          type="button"
          className={styles.keyOnly}
          aria-pressed={keyOnly}
          disabled={keyCount === 0 && !keyOnly}
          onClick={() => setKeyOnly((value) => !value)}
        >
          <Flag size={12} aria-hidden />
          {ts('agentFlow.pool.decision.keyOnly')}
          <span className={styles.keyOnlyCount}>{keyCount}</span>
        </button>
      </div>

      {rows.length === 0 ? (
        <p className={styles.empty}>{ts('agentFlow.pool.decision.emptyKeyOnly')}</p>
      ) : (
        <div role="list" aria-label={ts('agentFlow.pool.decision.treeAria')}>
          {rows.map((row) => {
            if (row.type === 'evidence' && row.evidence) {
              return (
                <div
                  key={row.id}
                  role="listitem"
                  className={styles.evidenceRow}
                  data-status={row.evidence.status}
                  style={{ '--depth': row.depth } as CSSProperties}
                >
                  <EvidenceLine evidence={row.evidence} ts={ts} />
                </div>
              )
            }
            const decision = row.decision
            const title = decisionTitle(decision, ts)
            const ScaleIcon = SCALE_ICON[decision.scale]
            const selected = selectedId === decision.id
            const { outcome } = decision
            const showBubbles = row.hasChildren && !row.expanded
            const policyDecision =
              decision.kind === 'policy' ? String(decision.titleParams?.decision ?? '') : ''
            return (
              <div
                key={decision.id}
                role="listitem"
                className={styles.item}
                style={{ '--depth': row.depth } as CSSProperties}
              >
                <div
                  className={styles.row}
                  data-key={decision.importance.key ? 'true' : undefined}
                  data-status={decision.status}
                  data-scale={decision.scale}
                  data-selected={selected ? 'true' : undefined}
                >
                  {row.hasChildren ? (
                    <button
                      type="button"
                      className={styles.chevron}
                      aria-expanded={row.expanded}
                      aria-label={ts(
                        row.expanded
                          ? 'agentFlow.pool.decision.collapse'
                          : 'agentFlow.pool.decision.expand',
                      )}
                      onClick={() => toggle(decision.id)}
                    >
                      {row.expanded ? (
                        <ChevronDown size={12} aria-hidden />
                      ) : (
                        <ChevronRight size={12} aria-hidden />
                      )}
                    </button>
                  ) : (
                    <span className={styles.chevronSpacer} aria-hidden />
                  )}
                  <button
                    type="button"
                    data-decision-row={decision.id}
                    className={styles.main}
                    aria-pressed={selected}
                    title={title}
                    onClick={() => setSelectedId(selected ? null : decision.id)}
                  >
                    <span
                      className={styles.scale}
                      data-scale={decision.scale}
                      title={ts(`agentFlow.pool.decision.scale.${decision.scale}`)}
                    >
                      <ScaleIcon size={13} aria-hidden />
                    </span>
                    <span className={styles.titleBlock}>
                      <span className={styles.title}>{title}</span>
                      <span className={styles.chips}>
                        {decision.importance.key ? (
                          <span className={styles.keyBadge}>
                            <Flag size={12} aria-hidden />
                            {ts('agentFlow.pool.decision.keyBadge')}
                          </span>
                        ) : null}
                        <span className={styles.kindTag}>
                          {ts(`agentFlow.pool.decision.kind.${decision.kind}`)}
                        </span>
                        {decision.origin === 'reviewed' ? (
                          <span className={styles.originTag} data-origin="reviewed">
                            {ts('agentFlow.pool.decision.origin.reviewed')}
                          </span>
                        ) : null}
                        {policyDecision ? (
                          <span className={styles.statusTag} data-status="failed">
                            {ts(`agentFlow.pool.decision.policy.${policyDecision}`)}
                          </span>
                        ) : null}
                        {decision.attempt && decision.attempt > 1 ? (
                          <span className={styles.kindTag}>
                            {ts('agentFlow.pool.attempt', { n: decision.attempt })}
                          </span>
                        ) : null}
                        {decision.status === 'failed' ||
                        decision.status === 'superseded' ||
                        decision.status === 'unverified' ||
                        decision.status === 'pending' ? (
                          <span className={styles.statusTag} data-status={decision.status}>
                            {decision.status === 'failed' ? (
                              <CircleAlert size={12} aria-hidden />
                            ) : null}
                            {ts(`agentFlow.pool.decision.status.${decision.status}`)}
                          </span>
                        ) : null}
                        {showBubbles && decision.subtreeHasFailed && decision.status !== 'failed' ? (
                          <span
                            className={styles.bubble}
                            data-tone="failed"
                            title={ts('agentFlow.pool.decision.bubbleFailed')}
                            aria-label={ts('agentFlow.pool.decision.bubbleFailed')}
                          />
                        ) : null}
                        {showBubbles && decision.subtreeHasKey && !decision.importance.key ? (
                          <span
                            className={styles.bubble}
                            data-tone="key"
                            title={ts('agentFlow.pool.decision.bubbleKey')}
                            aria-label={ts('agentFlow.pool.decision.bubbleKey')}
                          />
                        ) : null}
                      </span>
                    </span>
                    <span className={styles.outcome}>
                      {outcome.files > 0 ? (
                        <span className={styles.outcomeChip}>
                          {filesLabel(outcome.files, ts)}
                          {outcome.additions + outcome.deletions > 0 ? (
                            <span className={styles.diffStat}>
                              {' '}
                              +{outcome.additions} −{outcome.deletions}
                            </span>
                          ) : null}
                        </span>
                      ) : null}
                      {outcome.verify ? (
                        <span
                          className={styles.verifyChip}
                          data-verify={outcome.verify}
                          title={`${ts('agentFlow.pool.decision.summaryVerify')}: ${ts(
                            `agentFlow.pool.decision.verify.${outcome.verify}`,
                          )}`}
                        >
                          <VerifyIcon verify={outcome.verify} />
                          <span className={styles.srOnly}>
                            {ts(`agentFlow.pool.decision.verify.${outcome.verify}`)}
                          </span>
                        </span>
                      ) : null}
                    </span>
                    <span className={styles.time}>{decisionOffsetLabel(decision.startMs)}</span>
                  </button>
                </div>
                {selected ? <DecisionDetail decision={decision} ts={ts} /> : null}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default memo(AgentPoolDecisionTree)
