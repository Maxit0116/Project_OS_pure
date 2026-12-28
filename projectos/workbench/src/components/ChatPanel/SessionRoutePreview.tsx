import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import type { SessionRouteAction, SessionRouteSuggestionWithLlm } from '@contracts/index'
import { useI18n } from '../../i18n'
import { useSessionRouteStore } from '../../state/sessionRouteStore'
import styles from './SessionRoutePreview.module.css'

interface Props {
  suggestion: SessionRouteSuggestionWithLlm
  canSend?: boolean
  onConfirmAndSend?: () => void
}

export default function SessionRoutePreview({
  suggestion,
  canSend = false,
  onConfirmAndSend,
}: Props) {
  const { ts } = useI18n()
  const clearPreview = useSessionRouteStore((s) => s.clearPreview)
  const applyActionOverride = useSessionRouteStore((s) => s.applyActionOverride)
  const [action, setAction] = useState<SessionRouteAction>(suggestion.action)
  const [targetId, setTargetId] = useState(suggestion.targetSessionId)

  useEffect(() => {
    setAction(suggestion.action)
    setTargetId(suggestion.targetSessionId)
  }, [suggestion])

  const selected =
    suggestion.alternatives.find((item) => item.sessionId === targetId) ??
    suggestion.alternatives[0]

  const isLlmReviewed = suggestion.llmSource === 'llm'
  const showSessionPicker = action !== 'new' && suggestion.alternatives.length > 0

  const handleConfirm = async (andSend: boolean) => {
    const ok = await applyActionOverride(suggestion, action, targetId)
    if (ok && andSend) {
      onConfirmAndSend?.()
    }
  }

  return (
    <div className={styles.card} role="status" aria-live="polite">
      <div className={styles.header}>
        <span className={styles.badge}>{ts(`chat.sessionRoute.action.${action}`)}</span>
        <span className={styles.confidence}>
          {ts(`chat.sessionRoute.confidence.${suggestion.confidence}`)}
        </span>
        {isLlmReviewed ? (
          <span className={styles.llmBadge}>
            <Sparkles size={12} strokeWidth={1.75} aria-hidden />
            {ts('chat.sessionGraph.affinity.llmConfirmed')}
          </span>
        ) : null}
      </div>
      <div className={styles.title}>
        {action === 'new'
          ? ts('chat.sessionRoute.action.new')
          : (selected?.title ?? suggestion.title)}
      </div>
      {suggestion.llmRationale ? (
        <p className={styles.rationale}>{suggestion.llmRationale}</p>
      ) : null}
      {action !== 'new' && suggestion.workspaceTitle ? (
        <div className={styles.reasons}>
          <span className={styles.chip}>
            {ts('chat.sessionRoute.workspace', { title: suggestion.workspaceTitle })}
          </span>
        </div>
      ) : null}
      <div className={styles.reasons}>
        {(selected?.reasons ?? suggestion.reasons).map((reason) => (
          <span key={reason} className={styles.chip}>
            {ts(`chat.sessionRoute.reason.${reason}`)}
          </span>
        ))}
      </div>
      {showSessionPicker ? (
        <label className={styles.altLabel}>
          <span>{ts('chat.sessionRoute.pickAlternative')}</span>
          <select
            className={styles.select}
            value={targetId}
            onChange={(event) => setTargetId(event.target.value)}
          >
            {suggestion.alternatives.map((alt) => (
              <option key={alt.sessionId} value={alt.sessionId}>
                {alt.title}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className={styles.altLabel}>
        <span>{ts('chat.sessionRoute.actionLabel')}</span>
        <select
          className={styles.select}
          value={action}
          onChange={(event) => setAction(event.target.value as SessionRouteAction)}
        >
          <option value="stay">{ts('chat.sessionRoute.action.stay')}</option>
          <option value="switch">{ts('chat.sessionRoute.action.switch')}</option>
          <option value="branch">{ts('chat.sessionRoute.action.branch')}</option>
          <option value="new">{ts('chat.sessionRoute.action.new')}</option>
        </select>
      </label>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} onClick={() => clearPreview()}>
          {ts('chat.sessionRoute.cancel')}
        </button>
        <button
          type="button"
          className={canSend && onConfirmAndSend ? styles.secondary : styles.primary}
          onClick={() => void handleConfirm(false)}
        >
          {ts('chat.sessionRoute.confirm')}
        </button>
        {canSend && onConfirmAndSend ? (
          <button
            type="button"
            className={styles.primary}
            onClick={() => void handleConfirm(true)}
          >
            {ts('chat.sessionRoute.confirmAndSend')}
          </button>
        ) : null}
      </div>
      <p className={styles.hint}>{ts('chat.sessionRoute.sendHint')}</p>
    </div>
  )
}
