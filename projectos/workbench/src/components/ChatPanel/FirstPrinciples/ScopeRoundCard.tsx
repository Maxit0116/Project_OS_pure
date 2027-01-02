import { useMemo, useState } from 'react'
import type {
  FirstPrinciplesAnswerKind,
  FirstPrinciplesSession,
} from '@contracts/index'
import { FIRST_PRINCIPLES_SCOPE_ROUND_COUNT } from '@contracts/index'
import { useI18n } from '../../../i18n'
import Button from '../../ui/Button'
import PlanClarificationQuestionItem from '../PlanClarificationQuestionItem'
import {
  createInitialQuestionDrafts,
  resolvePlanQuestionAnswer,
  type PlanQuestionDraft,
} from '../planClarification'
import refinementStyles from '../PromptRefinementCard.module.css'
import styles from './FirstPrinciples.module.css'

interface Props {
  session: FirstPrinciplesSession
  submitting?: boolean
  onSubmit: (
    answers: Array<{
      questionId: string
      kind: FirstPrinciplesAnswerKind
      selectedOptionId?: string
      text?: string
    }>,
  ) => void
}

function initialDrafts(session: FirstPrinciplesSession): Record<string, PlanQuestionDraft> {
  const questions = session.activeScopeQuestions ?? []
  const drafts = createInitialQuestionDrafts(questions)
  for (const question of questions) {
    if (!drafts[question.id] && question.recommendedOptionId) {
      drafts[question.id] = { kind: 'option', optionId: question.recommendedOptionId }
    }
  }
  return drafts
}

export default function ScopeRoundCard({ session, submitting = false, onSubmit }: Props) {
  const { ts } = useI18n()
  const questions = session.activeScopeQuestions ?? []
  const [drafts, setDrafts] = useState<Record<string, PlanQuestionDraft>>(() =>
    initialDrafts(session),
  )

  const round = (session.scopeRoundIndex ?? 0) + 1
  const canSubmit = useMemo(
    () =>
      questions.length > 0 &&
      questions.every((question) => resolvePlanQuestionAnswer(question, drafts[question.id] ?? null)),
    [drafts, questions],
  )

  if (session.status !== 'scope_active' || questions.length === 0) return null

  return (
    <div
      className={refinementStyles.card}
      data-testid="first-principles-scope-card"
      style={{ ['--mode-color' as string]: 'var(--color-mode-ask, var(--tech-accent))' }}
    >
      <div className={refinementStyles.header}>
        <span className={refinementStyles.title}>{ts('firstPrinciples.scope.title')}</span>
        <span className={refinementStyles.badge}>
          {ts('firstPrinciples.scope.progress', {
            current: round,
            total: FIRST_PRINCIPLES_SCOPE_ROUND_COUNT,
          })}
        </span>
      </div>
      <p className={refinementStyles.explanation}>{ts('firstPrinciples.scope.intro')}</p>

      {(session.knownFacts?.length ?? 0) > 0 ? (
        <div className={styles.factBox}>
          <div className={styles.factTitle}>{ts('firstPrinciples.scope.facts')}</div>
          <ul className={styles.factList}>
            {session.knownFacts!.map((fact) => (
              <li key={`${fact.source ?? 'fact'}:${fact.text}`}>
                {fact.text}
                {fact.source ? <span className={styles.factSource}> · {fact.source}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {questions.map((question, index) => (
        <div key={question.id} className={styles.scopeQuestion}>
          {question.reflect ? <p className={styles.reflect}>{question.reflect}</p> : null}
          {question.scenario ? (
            <p className={styles.scenario}>
              {ts('firstPrinciples.scope.scenario')}: {question.scenario}
            </p>
          ) : null}
          <PlanClarificationQuestionItem
            question={question}
            index={index}
            draft={drafts[question.id] ?? null}
            disabled={submitting}
            recommendedOptionId={question.recommendedOptionId}
            recommendedLabel={ts('firstPrinciples.scope.recommended')}
            onChange={(draft) =>
              setDrafts((current) => ({
                ...current,
                [question.id]: draft,
              }))
            }
          />
        </div>
      ))}

      <div className={refinementStyles.actions}>
        <Button
          variant="mode"
          disabled={!canSubmit || submitting}
          onClick={() => {
            const answers: Array<{
              questionId: string
              kind: FirstPrinciplesAnswerKind
              selectedOptionId?: string
              text?: string
            }> = []
            for (const question of questions) {
              const resolved = resolvePlanQuestionAnswer(question, drafts[question.id] ?? null)
              if (!resolved) continue
              if (resolved.selectedOptionId && resolved.selectedOptionId !== '__custom__') {
                answers.push({
                  questionId: question.id,
                  kind: 'option',
                  selectedOptionId: resolved.selectedOptionId,
                })
                continue
              }
              answers.push({
                questionId: question.id,
                kind: 'custom',
                text: resolved.answer,
              })
            }
            onSubmit(answers)
          }}
        >
          {ts('firstPrinciples.scope.submit')}
        </Button>
      </div>
    </div>
  )
}
