import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, UserRound } from 'lucide-react'
import type {
  SpecialistAutonomy,
  SpecialistLanguage,
  SpecialistProposal,
  SpecialistResolution,
  SpecialistState,
  TopicCoverage,
} from '@contracts/index'
import { useI18n } from '../../i18n'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useSpecialistStore } from '../../state/specialistStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import Button from '../ui/Button'
import styles from './SpecialistPanel.module.css'

const AUTONOMY_LEVELS: Array<{
  value: SpecialistAutonomy
  label: string
  hint: string
}> = [
  {
    value: 'suggest_only',
    label: 'specialist.autonomySuggestOnly',
    hint: 'specialist.autonomySuggestOnlyHint',
  },
  {
    value: 'standard',
    label: 'specialist.autonomyStandard',
    hint: 'specialist.autonomyStandardHint',
  },
  {
    value: 'hands_off',
    label: 'specialist.autonomyHandsOff',
    hint: 'specialist.autonomyHandsOffHint',
  },
]

const KIND_LABEL: Record<SpecialistProposal['kind'], string> = {
  gap: 'specialist.kindGap',
  default_fill: 'specialist.kindDefaultFill',
  fork: 'specialist.kindFork',
  risk: 'specialist.kindRisk',
}

const STATUS_LABEL: Record<TopicCoverage['status'], string> = {
  decided: 'specialist.statusDecided',
  defaulted: 'specialist.statusDefaulted',
  covered: 'specialist.statusCovered',
  deferred: 'specialist.statusDeferred',
  not_needed: 'specialist.statusNotNeeded',
  blocked: 'specialist.statusBlocked',
  snoozed: 'specialist.statusSnoozed',
  gap: 'specialist.statusGap',
}

export default function SpecialistPanel() {
  const { ts, locale } = useI18n()
  const language: SpecialistLanguage = locale === 'zh' ? 'zh' : 'en'
  const client = useWorkbenchStore((s) => s.client)
  const project = useWorkbenchStore((s) => s.project)
  const activeAgentDefinitionId = useWorkbenchStore((s) => s.activeAgentDefinitionId)
  const messageCount = useWorkbenchStore((s) => s.messages.length)
  const sessionsLoading = useChatSessionStore((s) => s.loading)
  const refinementConfirmed = useWorkbenchStore((s) => s.refinementConfirmed)

  const state = useSpecialistStore((s) => s.byPlaybook)
  const error = useSpecialistStore((s) => s.error)
  const load = useSpecialistStore((s) => s.load)
  const resolve = useSpecialistStore((s) => s.resolve)
  const setAutonomy = useSpecialistStore((s) => s.setAutonomy)
  const beginSpecialistDraft = useSpecialistStore((s) => s.beginSpecialistDraft)
  const playbooks = useSpecialistStore((s) => s.playbooks)
  const loadPlaybooks = useSpecialistStore((s) => s.loadPlaybooks)
  const setReviewed = useSpecialistStore((s) => s.setReviewed)
  const activeRunId = useWorkbenchStore((s) => s.activeRunId)

  const [playbookIds, setPlaybookIds] = useState<string[]>([])
  const [expanded, setExpanded] = useState(false)
  /** Milestone review: set when a run ends while a specialist is attached. */
  const [milestone, setMilestone] = useState<{ delta: number } | null>(null)
  const runStartedRef = useRef<{ runId: string; resolved: number } | null>(null)
  const projectId = project?.projectId

  useEffect(() => {
    if (!client?.getWorkforceAgent || !projectId || !activeAgentDefinitionId) {
      setPlaybookIds([])
      return
    }
    let cancelled = false
    void client
      .getWorkforceAgent(projectId, activeAgentDefinitionId)
      .then((definition) => {
        if (!cancelled) setPlaybookIds(definition.config.playbookIds ?? [])
      })
      .catch(() => {
        if (!cancelled) setPlaybookIds([])
      })
    return () => {
      cancelled = true
    }
  }, [client, projectId, activeAgentDefinitionId])

  const playbookId = playbookIds[0] ?? null
  useEffect(() => {
    if (playbookId) void load(playbookId, language)
  }, [playbookId, language, load, refinementConfirmed])

  const showCta =
    !sessionsLoading && !playbookId && !activeAgentDefinitionId && messageCount === 0
  useEffect(() => {
    if (showCta && client) void loadPlaybooks(language)
  }, [showCta, client, language, loadPlaybooks])

  const resolvedNow = playbookId ? (state[playbookId]?.counts.resolved ?? null) : null
  useEffect(() => {
    if (!playbookId) {
      runStartedRef.current = null
      return
    }
    if (activeRunId) {
      if (runStartedRef.current?.runId !== activeRunId) {
        runStartedRef.current = { runId: activeRunId, resolved: resolvedNow ?? 0 }
        setMilestone(null)
      }
      return
    }
    const started = runStartedRef.current
    if (!started) return
    runStartedRef.current = null
    void load(playbookId, language).then(() => {
      const after = useSpecialistStore.getState().byPlaybook[playbookId]?.counts.resolved ?? 0
      setMilestone({ delta: Math.max(0, after - started.resolved) })
      setExpanded(true)
    })
    // resolvedNow is intentionally read only when a run starts/ends.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRunId, playbookId, language, load])

  if (!playbookId) {
    if (!showCta || playbooks.length === 0) return null
    return (
      <div className={styles.cta} data-testid="specialist-cta">
        <div className={styles.ctaHead}>
          <UserRound size={14} aria-hidden />
          <span className={styles.ctaText}>{ts('specialist.ctaTitle')}</span>
        </div>
        <div className={styles.ctaActions}>
          {playbooks.map((playbook) => (
            <Button
              key={playbook.id}
              size="sm"
              variant="secondary"
              title={playbook.description}
              onClick={() => void beginSpecialistDraft(playbook.id, language)}
            >
              {ts('specialist.ctaAdd', { name: playbook.specialistName })}
            </Button>
          ))}
        </div>
      </div>
    )
  }

  const view = state[playbookId]
  if (!view) return null

  return (
    <SpecialistCoverageView
      view={view}
      expanded={expanded}
      onToggle={() => setExpanded((value) => !value)}
      milestone={milestone}
      error={error}
      onResolve={(topicId, resolution) => void resolve(playbookId, topicId, resolution, language)}
      onSetAutonomy={(autonomy) => void setAutonomy(playbookId, autonomy, language)}
      onSetReviewed={(reviewed) => void setReviewed(playbookId, reviewed, language)}
    />
  )
}

export interface SpecialistCoverageViewProps {
  view: SpecialistState
  expanded: boolean
  onToggle: () => void
  milestone: { delta: number } | null
  error: string | null
  onResolve: (topicId: string, resolution: SpecialistResolution) => void
  onSetAutonomy: (autonomy: SpecialistAutonomy) => void
  onSetReviewed: (reviewed: boolean) => void
}

/** Presentational coverage card: all data and actions come in through props. */
export function SpecialistCoverageView({
  view,
  expanded,
  onToggle,
  milestone,
  error,
  onResolve,
  onSetAutonomy,
  onSetReviewed,
}: SpecialistCoverageViewProps) {
  const { ts } = useI18n()
  const [showAllTopics, setShowAllTopics] = useState(false)
  const act = (proposal: Pick<SpecialistProposal, 'topicId'>, resolution: SpecialistResolution) =>
    onResolve(proposal.topicId, resolution)

  const reviewable = view.topics.filter(
    (topic) =>
      topic.status === 'decided' ||
      topic.status === 'not_needed' ||
      topic.status === 'deferred',
  )

  return (
    <section className={styles.panel} data-testid="specialist-panel" aria-label={view.playbook.name}>
      <button
        type="button"
        className={styles.header}
        aria-expanded={expanded}
        aria-label={ts('specialist.toggle')}
        onClick={() => onToggle()}
      >
        {expanded ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
        <UserRound size={14} aria-hidden />
        <span className={styles.title}>{view.playbook.specialistName}</span>
        <span className={styles.coverage}>
          {ts('specialist.coverage', {
            resolved: view.counts.resolved,
            total: view.counts.total,
          })}
        </span>
        {view.playbook.reviewStatus === 'unreviewed' ? (
          <span className={styles.badge}>{ts('specialist.draftBadge')}</span>
        ) : (
          <span className={styles.badge}>{ts('specialist.reviewedBadge')}</span>
        )}
      </button>
      <div
        className={styles.bar}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={view.counts.resolvedPercent}
      >
        <div className={styles.barFill} style={{ width: `${view.counts.resolvedPercent}%` }} />
      </div>

      {expanded ? (
        <div className={styles.body}>
          {milestone ? (
            <p className={styles.milestone} role="status" data-testid="specialist-milestone">
              {ts('specialist.milestoneTitle')}
              {milestone.delta > 0
                ? ` ${ts('specialist.milestoneProgress', { count: milestone.delta })}`
                : ''}
            </p>
          ) : null}
          <h4 className={styles.sectionTitle}>{ts('specialist.nextUp')}</h4>
          {view.nextUp.length === 0 ? (
            <p className={styles.muted}>{ts('specialist.nextUpEmpty')}</p>
          ) : (
            <ul className={styles.list}>
              {view.nextUp.map((proposal) => (
                <li key={proposal.id} className={styles.card} data-proposal-kind={proposal.kind}>
                  <div className={styles.cardHead}>
                    <span className={styles.cardTitle}>{proposal.title}</span>
                    <span className={styles.kind}>{ts(KIND_LABEL[proposal.kind])}</span>
                    {!proposal.reversible ? (
                      <span className={styles.warn}>{ts('specialist.hardToUndo')}</span>
                    ) : null}
                  </div>
                  <p className={styles.why}>{proposal.why}</p>
                  {proposal.question ? (
                    <p className={styles.question}>{proposal.question}</p>
                  ) : null}
                  {proposal.recommendation && !proposal.options ? (
                    <p className={styles.recommendation}>{proposal.recommendation}</p>
                  ) : null}
                  <div className={styles.actions}>
                    {proposal.kind === 'fork' && proposal.options
                      ? proposal.options.map((option) => (
                          <Button
                            key={option.id}
                            size="sm"
                            variant={option.recommended ? 'mode' : 'secondary'}
                            title={option.description}
                            onClick={() => act(proposal, { kind: 'adopt', optionId: option.id })}
                          >
                            {option.label}
                            {option.recommended ? ` · ${ts('specialist.recommended')}` : ''}
                          </Button>
                        ))
                      : (
                        <Button
                          size="sm"
                          variant="mode"
                          onClick={() => act(proposal, { kind: 'adopt' })}
                        >
                          {proposal.kind === 'default_fill'
                            ? ts('specialist.acceptDefault')
                            : ts('specialist.adopt')}
                        </Button>
                      )}
                    <Button size="sm" variant="ghost" onClick={() => act(proposal, { kind: 'defer' })}>
                      {ts('specialist.defer')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => act(proposal, { kind: 'not_needed' })}
                    >
                      {ts('specialist.notNeeded')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {view.agentDefaults.length > 0 ? (
            <>
              <h4 className={styles.sectionTitle}>{ts('specialist.agentDefaults')}</h4>
              <p className={styles.muted}>{ts('specialist.agentDefaultsHelp')}</p>
              <ul className={styles.list}>
                {view.agentDefaults.map((topic) => (
                  <li key={topic.topicId} className={styles.row}>
                    <span className={styles.rowText}>
                      <strong>{topic.title}</strong>
                      {topic.decision?.choice ? ` — ${topic.decision.choice}` : ''}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => act(topic, { kind: 'acknowledge' })}
                    >
                      {ts('specialist.acknowledge')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => act(topic, { kind: 'reopen' })}
                    >
                      {ts('specialist.undo')}
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          <h4 className={styles.sectionTitle}>{ts('specialist.autonomyTitle')}</h4>
          <div className={styles.segmented} role="radiogroup" aria-label={ts('specialist.autonomyTitle')}>
            {AUTONOMY_LEVELS.map((level) => (
              <button
                key={level.value}
                type="button"
                role="radio"
                aria-checked={view.autonomy === level.value}
                title={ts(level.hint)}
                className={`${styles.segment} ${view.autonomy === level.value ? styles.segmentActive : ''}`}
                onClick={() => onSetAutonomy(level.value)}
              >
                {ts(level.label)}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={styles.linkButton}
            aria-expanded={showAllTopics}
            onClick={() => setShowAllTopics((value) => !value)}
          >
            {showAllTopics ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
            {ts('specialist.allTopics')}
          </button>
          {showAllTopics ? (
            <ul className={styles.list}>
              {view.topics.map((topic) => (
                <li key={topic.topicId} className={styles.row} data-topic-status={topic.status}>
                  <span className={styles.rowText}>{topic.title}</span>
                  <span className={styles.status}>{ts(STATUS_LABEL[topic.status])}</span>
                  {reviewable.includes(topic) ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => act(topic, { kind: 'reopen' })}
                    >
                      {ts('specialist.reopen')}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          <p className={styles.muted}>
            {view.playbook.reviewStatus === 'unreviewed' ? ts('specialist.reviewHelp') : null}
          </p>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              onSetReviewed(view.playbook.reviewStatus === 'unreviewed')
            }
          >
            {view.playbook.reviewStatus === 'unreviewed'
              ? ts('specialist.markReviewed')
              : ts('specialist.unmarkReviewed')}
          </Button>
          {error ? <p className={styles.error}>{error}</p> : null}
        </div>
      ) : null}
    </section>
  )
}
