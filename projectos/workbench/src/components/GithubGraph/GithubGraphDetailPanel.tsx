import { FeatureIcon } from '../ui/iconRegistry'
import { useEffect, useState } from 'react'
import {
  GitBranch,
  GitPullRequest,
  Trash2,
  X,
} from 'lucide-react'
import type {
  GithubFeature,
  GithubFeatureStatus,
} from '@contracts/index'
import { useI18n } from '../../i18n'
import type { FeatureAssociation, FeatureAssociations } from './featureDetailModel'
import styles from './GithubGraphDetailPanel.module.css'

const FEATURE_STATUSES: GithubFeatureStatus[] = [
  'planned',
  'active',
  'blocked',
  'done',
  'archived',
]

type Props = {
  kind: 'feature'
  feature?: GithubFeature | null
  branchCount?: number
  prCount?: number
  /** Feature associations (branches / PRs / issues) for the editor. */
  associations?: FeatureAssociations
  /** Features eligible to become the parent (cycle-safe). */
  reparentOptions?: { id: string; title: string }[]
  onOpenHistory?: () => void
  onRenameFeature?: (title: string) => void
  onChangeFeatureStatus?: (status: GithubFeatureStatus) => void
  onReparentFeature?: (parentId: string | null) => void
  onDeleteFeature?: () => void
  onRemoveAssociation?: (relationId: string) => void
  onClose?: () => void
  loading?: boolean
  mutating?: boolean
  style?: React.CSSProperties
}

export default function GithubGraphDetailPanel({
  kind,
  feature,
  branchCount = 0,
  prCount = 0,
  associations,
  reparentOptions = [],
  onOpenHistory,
  onRenameFeature,
  onChangeFeatureStatus,
  onReparentFeature,
  onDeleteFeature,
  onRemoveAssociation,
  onClose,
  loading = false,
  mutating = false,
  style,
}: Props) {
  const { ts } = useI18n()
  const [titleDraft, setTitleDraft] = useState(feature?.title ?? '')
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    setTitleDraft(feature?.title ?? '')
    setConfirmDelete(false)
  }, [feature?.id, feature?.title])

  const commitTitle = feature?.title ?? ''
  function commitRename() {
    const trimmed = titleDraft.trim()
    if (!onRenameFeature || !trimmed || trimmed === commitTitle) return
    onRenameFeature(trimmed)
  }

  return (
    <aside
      className={styles.popover}
      style={style}
      data-node-popup=""
      data-detail-popover=""
      role="dialog"
      aria-label={ts('chat.githubGraph.kindFeature')}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className={styles.header}>
        <div className={styles.kind}>
          <FeatureIcon size={12} strokeWidth={1.75} aria-hidden />
          {ts('chat.githubGraph.kindFeature')}
        </div>
        {onClose ? (
          <button type="button" className={styles.close} onClick={onClose}>
            {ts('chat.githubGraph.detailClose')}
          </button>
        ) : null}
      </div>

      {loading ? (
        <p className={styles.meta}>{ts('chat.githubGraph.loading')}</p>
      ) : null}

      {kind === 'feature' && feature ? (
        <>
          {onRenameFeature ? (
            <div className={styles.section}>
              <label className={styles.label} htmlFor="gh-feature-title">
                {ts('chat.githubGraph.detailFeatureTitle')}
              </label>
              <input
                id="gh-feature-title"
                className={styles.editInput}
                value={titleDraft}
                disabled={mutating}
                aria-label={ts('chat.githubGraph.detailFeatureTitle')}
                onChange={(event) => setTitleDraft(event.target.value)}
                onBlur={commitRename}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    commitRename()
                  }
                }}
              />
            </div>
          ) : (
            <h3 className={styles.title}>{feature.title}</h3>
          )}

          {feature.description ? (
            <p className={styles.description}>{feature.description}</p>
          ) : null}

          <div className={styles.meta}>
            <span className={styles.badge}>
              <GitBranch size={12} strokeWidth={1.75} aria-hidden /> {branchCount}
            </span>
            <span className={styles.badge}>
              <GitPullRequest size={12} strokeWidth={1.75} aria-hidden /> {prCount}
            </span>
          </div>

          {onChangeFeatureStatus ? (
            <div className={styles.section}>
              <label className={styles.label} htmlFor="gh-feature-status">
                {ts('chat.githubGraph.detailFeatureStatus')}
              </label>
              <select
                id="gh-feature-status"
                className={styles.editSelect}
                value={feature.status}
                disabled={mutating}
                onChange={(event) =>
                  onChangeFeatureStatus(event.target.value as GithubFeatureStatus)
                }
              >
                {FEATURE_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {ts(`chat.githubGraph.featureStatus_${status}`)}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className={styles.meta}>
              <span className={styles.badge}>
                {ts(`chat.githubGraph.featureStatus_${feature.status}`)}
              </span>
            </div>
          )}

          {onReparentFeature ? (
            <div className={styles.section}>
              <label className={styles.label} htmlFor="gh-feature-parent">
                {ts('chat.githubGraph.detailFeatureParent')}
              </label>
              <select
                id="gh-feature-parent"
                className={styles.editSelect}
                value={feature.parentFeatureId ?? ''}
                disabled={mutating}
                onChange={(event) =>
                  onReparentFeature(event.target.value ? event.target.value : null)
                }
              >
                <option value="">
                  {ts('chat.githubGraph.detailFeatureParentNone')}
                </option>
                {reparentOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.title}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {associations ? (
            <FeatureAssociationList
              associations={associations}
              mutating={mutating}
              {...(onRemoveAssociation ? { onRemove: onRemoveAssociation } : {})}
            />
          ) : null}

          <div className={styles.actions}>
            {onOpenHistory ? (
              <button
                type="button"
                className={styles.primary}
                onClick={onOpenHistory}
              >
                {ts('chat.githubGraph.openInHistory')}
              </button>
            ) : null}
            {onDeleteFeature ? (
              confirmDelete ? (
                <>
                  <button
                    type="button"
                    className={styles.danger}
                    disabled={mutating}
                    onClick={onDeleteFeature}
                  >
                    <Trash2 size={12} strokeWidth={1.75} aria-hidden />
                    {ts('chat.githubGraph.detailConfirmDeleteFeature')}
                  </button>
                  <button
                    type="button"
                    className={styles.ghost}
                    disabled={mutating}
                    onClick={() => setConfirmDelete(false)}
                  >
                    {ts('chat.githubGraph.menuBack')}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className={styles.ghost}
                  disabled={mutating}
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 size={12} strokeWidth={1.75} aria-hidden />
                  {ts('chat.githubGraph.detailDeleteFeature')}
                </button>
              )
            ) : null}
          </div>
        </>
      ) : null}
    </aside>
  )
}

function FeatureAssociationList({
  associations,
  mutating,
  onRemove,
}: {
  associations: FeatureAssociations
  mutating: boolean
  onRemove?: (relationId: string) => void
}) {
  const { ts } = useI18n()
  const groups: { label: string; items: FeatureAssociation[] }[] = [
    { label: ts('chat.githubGraph.detailFeatureBranches'), items: associations.branches },
    { label: ts('chat.githubGraph.detailFeaturePrs'), items: associations.prs },
    { label: ts('chat.githubGraph.detailFeatureIssues'), items: associations.issues },
  ]
  const hasAny = groups.some((group) => group.items.length > 0)
  if (!hasAny) {
    return (
      <div className={styles.section}>
        <div className={styles.label}>
          {ts('chat.githubGraph.detailFeatureAssociations')}
        </div>
        <p className={styles.meta}>{ts('chat.githubGraph.detailNoAssociations')}</p>
      </div>
    )
  }
  return (
    <div className={styles.section}>
      <div className={styles.label}>
        {ts('chat.githubGraph.detailFeatureAssociations')}
      </div>
      {groups.map((group) =>
        group.items.length > 0 ? (
          <ul key={group.label} className={styles.list}>
            {group.items.map((item) => (
              <li key={item.relationId} className={styles.assocRow}>
                <span className={styles.assocLabel}>{item.label}</span>
                {item.stale || item.missing ? (
                  <span className={styles.staleBadge}>
                    {item.missing
                      ? ts('chat.githubGraph.detailFeatureMissing')
                      : ts('chat.githubGraph.detailFeatureStale')}
                  </span>
                ) : null}
                {onRemove ? (
                  <button
                    type="button"
                    className={styles.assocRemove}
                    disabled={mutating}
                    aria-label={ts('chat.githubGraph.detailRemoveAssociation')}
                    title={ts('chat.githubGraph.detailRemoveAssociation')}
                    onClick={() => onRemove(item.relationId)}
                  >
                    <X size={12} strokeWidth={1.75} aria-hidden />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null,
      )}
    </div>
  )
}
