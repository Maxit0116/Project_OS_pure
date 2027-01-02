import { useState } from 'react'
import { useI18n } from '../../../i18n'
import { useOrganizationV2Store } from '../state/organizationV2Store'
import type { OrgClone } from '../state/types'
import CloneDecisionChat from './CloneDecisionChat'
import LiveExecutionStrip from './LiveExecutionStrip'
import styles from './FocusDrawer.module.css'

interface Props {
  clone: OrgClone
}

export default function CleanCloneWorkspace({ clone }: Props) {
  const { ts, locale } = useI18n()
  const lang = locale === 'zh' ? 'zh' : 'en'
  const [draft, setDraft] = useState('')
  const snapshot = useOrganizationV2Store((s) => s.snapshot)
  const expanded = useOrganizationV2Store((s) => Boolean(s.executionStripExpandedByClone[clone.id]))
  const toggleExecutionStrip = useOrganizationV2Store((s) => s.toggleExecutionStrip)
  const sendCloneSteer = useOrganizationV2Store((s) => s.sendCloneSteer)
  const promoteCloneRule = useOrganizationV2Store((s) => s.promoteCloneRule)

  const blueprint = snapshot.blueprints.find((b) => b.id === clone.blueprintId)
  const running = clone.status === 'running' || clone.status === 'verifying'
  const gate = snapshot.gates.find((g) => g.cloneId === clone.id)
  const budgetAlert = snapshot.budgetAlerts.find((a) => a.cloneId === clone.id)
  const warRoom = snapshot.warRooms.find(
    (room) =>
      (room.status === 'open' || room.status === 'summarizing') &&
      room.participantCloneIds.includes(clone.id),
  )

  const submit = () => {
    const text = draft.trim()
    if (!text) return
    void sendCloneSteer(clone.id, text)
    setDraft('')
  }

  return (
    <div className={styles.workspace} data-clean-clone-workspace={clone.id}>
      <div className={styles.workspaceHeader}>
        <div>
          <div className={styles.workspaceTitle}>{clone.title}</div>
          <div className={styles.workspaceSub}>
            {blueprint?.displayName[lang] ?? clone.blueprintId} ·{' '}
            {ts(`organizationV2.cloneStatus.${clone.status}`)}
            {running ? ` · ${ts('organizationV2.workspace.runningHint')}` : ''}
          </div>
          <div className={styles.primitiveBadgeRow} data-clone-primitives="">
            {gate?.status === 'circuit_open' ? (
              <span className={styles.primitiveBadge} data-primitive="gate">
                {ts('organizationV2.primitives.cloneGateOpen')}
              </span>
            ) : null}
            {budgetAlert?.level === 'hard' ? (
              <span className={styles.primitiveBadge} data-primitive="budget" data-budget-level="hard">
                {ts('organizationV2.primitives.cloneBudgetHard')}
              </span>
            ) : budgetAlert ? (
              <span className={styles.primitiveBadge} data-primitive="budget" data-budget-level="soft">
                {ts('organizationV2.primitives.cloneBudgetSoft')}
              </span>
            ) : null}
            {warRoom ? (
              <span className={styles.primitiveBadge} data-primitive="war_room">
                {ts('organizationV2.primitives.cloneWarRoom')}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <LiveExecutionStrip
        clone={clone}
        expanded={expanded}
        onToggle={() => toggleExecutionStrip(clone.id)}
      />

      {clone.overrideRules.length > 0 ? (
        <div className={styles.ruleDiffBadgeRow} data-active-rule-diff="">
          {clone.overrideRules.map((rule) => (
            <div key={rule.id} className={styles.ruleDiffBadge} data-override-rule={rule.id}>
              <span>
                {ts('organizationV2.workspace.overrideRule')}: {rule.statement}
              </span>
              <button
                type="button"
                className={styles.promoteBtn}
                data-promote-rule={rule.id}
                onClick={() => void promoteCloneRule(clone.id, rule.id)}
              >
                {ts('organizationV2.workspace.promoteRule')}
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <CloneDecisionChat clone={clone} />

      <div className={styles.composer} data-clone-composer="">
        <textarea
          className={styles.input}
          value={draft}
          rows={2}
          placeholder={ts('organizationV2.workspace.inputPlaceholder')}
          aria-label={ts('organizationV2.workspace.inputLabel')}
          data-never-disabled-input=""
          disabled={false}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              submit()
            }
          }}
        />
        <button
          type="button"
          className={styles.sendBtn}
          data-clone-send=""
          disabled={!draft.trim()}
          onClick={submit}
        >
          {ts('common.send')}
        </button>
      </div>
    </div>
  )
}
