import { useI18n } from '../../../i18n'
import { useOrganizationV2Store } from '../state/organizationV2Store'
import type { RuleDiffPreview } from '../state/types'
import styles from './RuleDiffCard.module.css'

interface Props {
  embedded?: boolean
  onLaunched?: () => void
  /** Optional override for SSR / unit tests — defaults to store preview. */
  previewOverride?: RuleDiffPreview | null
}

export default function RuleDiffCard({
  embedded = false,
  onLaunched,
  previewOverride,
}: Props) {
  const { ts } = useI18n()
  const storePreview = useOrganizationV2Store((s) => s.ruleDiffPreview)
  const preview = previewOverride === undefined ? storePreview : previewOverride
  const toggleInheritedCollapsed = useOrganizationV2Store((s) => s.toggleInheritedCollapsed)
  const toggleRuleDiffRowKeepParent = useOrganizationV2Store((s) => s.toggleRuleDiffRowKeepParent)
  const launchCloneFromRuleDiff = useOrganizationV2Store((s) => s.launchCloneFromRuleDiff)
  const setRuleDiffPreview = useOrganizationV2Store((s) => s.setRuleDiffPreview)

  if (!preview) return null

  const inherited = preview.rows.filter((row) => !row.patchStatement && !row.conflict)
  const overrides = preview.rows.filter((row) => row.patchStatement || row.conflict)

  return (
    <section
      className={`${styles.root} ${embedded ? styles.embedded : ''}`}
      data-rule-diff-card={preview.id}
      data-ready={preview.readyToLaunch ? 'true' : 'false'}
    >
      <div className={styles.header}>
        <div>
          <div className={styles.title}>{ts('organizationV2.ruleDiff.title')}</div>
          <div className={styles.subtitle}>{preview.missionPrompt}</div>
        </div>
        <button
          type="button"
          className={styles.dismiss}
          aria-label={ts('common.close')}
          onClick={() => setRuleDiffPreview(null)}
        >
          ×
        </button>
      </div>

      <button
        type="button"
        className={styles.collapse}
        data-inherited-toggle=""
        aria-expanded={!preview.inheritedCollapsed}
        onClick={toggleInheritedCollapsed}
      >
        {preview.inheritedCollapsed
          ? ts('organizationV2.ruleDiff.showInherited', { count: inherited.length })
          : ts('organizationV2.ruleDiff.hideInherited')}
      </button>

      {!preview.inheritedCollapsed ? (
        <ul className={styles.list} data-inherited-rules="">
          {inherited.map((row) => (
            <li key={row.fingerprint} data-diff-row={row.fingerprint} data-conflict="false">
              <span className={styles.tier}>{row.baselineTier}</span>
              <span>{row.baselineStatement}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className={styles.sectionLabel}>{ts('organizationV2.ruleDiff.overrides')}</div>
      <ul className={styles.list} data-override-rules="">
        {overrides.map((row) => (
          <li
            key={row.fingerprint}
            data-diff-row={row.fingerprint}
            data-conflict={row.conflict ? 'true' : 'false'}
            className={row.conflict ? styles.conflictRow : undefined}
          >
            <div className={styles.rowMain}>
              <span className={styles.tier}>{row.baselineTier}</span>
              <span className={styles.baseline}>{row.baselineStatement}</span>
              <span className={styles.arrow}>→</span>
              <span className={styles.patch}>{row.patchStatement ?? '—'}</span>
            </div>
            {row.conflict ? (
              <label className={styles.keepParent}>
                <input
                  type="checkbox"
                  checked={row.keepParent}
                  data-keep-parent={row.fingerprint}
                  onChange={(event) =>
                    toggleRuleDiffRowKeepParent(row.fingerprint, event.target.checked)
                  }
                />
                {ts('organizationV2.ruleDiff.keepParent')}
              </label>
            ) : null}
          </li>
        ))}
      </ul>

      <div className={styles.footer}>
        <button
          type="button"
          className={styles.launch}
          data-launch-clone=""
          disabled={!preview.readyToLaunch}
          onClick={() => {
            void launchCloneFromRuleDiff().then((id) => {
              if (id) onLaunched?.()
            })
          }}
        >
          {ts('organizationV2.ruleDiff.launchClone')}
        </button>
      </div>
    </section>
  )
}
