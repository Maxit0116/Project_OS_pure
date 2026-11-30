import { useEffect, useState } from 'react'
import {
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import type {
  GithubFeature,
  GithubFeatureStatus,
  WorkspaceGitCheckRun,
  WorkspaceGitCommitDetail,
} from '@contracts/index'
import { useI18n } from '../../i18n'
import type { FeatureAssociation, FeatureAssociations } from './featureDetailModel'
import styles from './GithubGraphDetailPanel.module.css'

type DetailTab = 'information' | 'changes' | 'files'

const FEATURE_STATUSES: GithubFeatureStatus[] = [
  'planned',
  'active',
  'blocked',
  'done',
  'archived',
]

type Props = {
  kind: 'commit' | 'feature'
  commitDetail?: WorkspaceGitCommitDetail | null
  feature?: GithubFeature | null
  branchCount?: number
  prCount?: number
  checkRuns?: WorkspaceGitCheckRun[]
  /** Feature associations (branches / PRs / issues) for the editor. */
  associations?: FeatureAssociations
  /** Features eligible to become the parent (cycle-safe). */
  reparentOptions?: { id: string; title: string }[]
  onOpenHistory?: () => void
  onSafeRevert?: () => void
  onRenameFeature?: (title: string) => void
  onChangeFeatureStatus?: (status: GithubFeatureStatus) => void
  onReparentFeature?: (parentId: string | null) => void
  onDeleteFeature?: () => void
  onRemoveAssociation?: (relationId: string) => void
  onClose?: () => void
  loading?: boolean
  mutating?: boolean
  style?: React.CSSProperties
  /** Fixed right pane in swimlane mode (not floating popover). */
  docked?: boolean
}

export default function GithubGraphDetailPanel({
  kind,
  commitDetail,
  feature,
  branchCount = 0,
  prCount = 0,
  checkRuns = [],
  associations,
  reparentOptions = [],
  onOpenHistory,
  onSafeRevert,
  onRenameFeature,
  onChangeFeatureStatus,
  onReparentFeature,
  onDeleteFeature,
  onRemoveAssociation,
  onClose,
  loading = false,
  mutating = false,
  style,
  docked = false,
}: Props) {
  const { ts } = useI18n()
  const [tab, setTab] = useState<DetailTab>('information')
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
      className={`${styles.popover}${docked ? ` ${styles.docked}` : ''}`}
      style={style}
      data-node-popup=""
      data-detail-popover=""
      role="dialog"
      aria-label={
        kind === 'commit'
          ? ts('chat.githubGraph.kindCommit')
          : ts('chat.githubGraph.kindFeature')
      }
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className={styles.header}>
        <div className={styles.kind}>
          {kind === 'commit' ? (
            <GitCommitHorizontal size={12} strokeWidth={2} aria-hidden />
          ) : (
            <Sparkles size={12} strokeWidth={2} aria-hidden />
          )}
          {kind === 'commit'
            ? ts('chat.githubGraph.kindCommit')
            : ts('chat.githubGraph.kindFeature')}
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

      {kind === 'commit' && commitDetail ? (
        <>
          {!commitDetail.ok ? (
            <p className={styles.error}>{commitDetail.message}</p>
          ) : (
            <>
              <h3 className={styles.title}>
                {commitDetail.commit?.message.split('\n')[0] ?? '—'}
              </h3>
              <div className={styles.tabs} role="tablist">
                {(
                  [
                    ['information', ts('chat.githubGraph.detailTabInformation')],
                    ['changes', ts('chat.githubGraph.detailTabChanges')],
                    ['files', ts('chat.githubGraph.detailTabFiles')],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={tab === id}
                    className={`${styles.tab}${tab === id ? ` ${styles.tabActive}` : ''}`}
                    onClick={() => setTab(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {tab === 'information' ? (
                <>
                  <div className={styles.meta}>
                    <code>{commitDetail.commit?.sha.slice(0, 12)}</code>
                    {commitDetail.commit?.authorName ? (
                      <span>{commitDetail.commit.authorName}</span>
                    ) : null}
                    {commitDetail.commit?.authoredAt ? (
                      <span>{commitDetail.commit.authoredAt}</span>
                    ) : null}
                  </div>
                  {(commitDetail.commit?.parentShas.length ?? 0) > 0 ? (
                    <div className={styles.section}>
                      <div className={styles.label}>
                        {ts('chat.githubGraph.detailParents')}
                      </div>
                      <ul className={styles.list}>
                        {commitDetail.commit?.parentShas.map((sha) => (
                          <li key={sha}>
                            <code>{sha.slice(0, 12)}</code>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {checkRuns.length > 0 ? (
                    <div className={styles.section}>
                      <div className={styles.label}>
                        {ts('chat.githubGraph.detailChecks')}
                      </div>
                      <ul className={styles.list}>
                        {checkRuns.map((run) => (
                          <li key={run.id}>
                            <span className={styles.badge}>
                              {run.name}: {run.conclusion ?? run.status}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {onSafeRevert ? (
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={styles.primary}
                        onClick={onSafeRevert}
                      >
                        {ts('chat.githubGraph.menuSafeRevert')}
                      </button>
                    </div>
                  ) : null}
                </>
              ) : null}

              {tab === 'changes' ? (
                <div className={styles.section}>
                  {commitDetail.patch ? (
                    <pre className={styles.patch}>
                      {commitDetail.patch}
                      {commitDetail.patchTruncated
                        ? `\n… ${ts('chat.githubGraph.detailPatchTruncated')}`
                        : ''}
                    </pre>
                  ) : (
                    <p className={styles.meta}>
                      {ts('chat.githubGraph.detailNoPatch')}
                    </p>
                  )}
                </div>
              ) : null}

              {tab === 'files' ? (
                <div className={styles.section}>
                  <div className={styles.label}>
                    {ts('chat.githubGraph.detailFiles')}
                    {commitDetail.patchTruncated
                      ? ` · ${ts('chat.githubGraph.detailPatchTruncated')}`
                      : ''}
                  </div>
                  {(commitDetail.files?.length ?? 0) === 0 ? (
                    <p className={styles.meta}>
                      {ts('chat.githubGraph.detailNoFiles')}
                    </p>
                  ) : (
                    <ul className={styles.fileList}>
                      {commitDetail.files?.map((file) => (
                        <li key={`${file.status}:${file.path}`}>
                          <span className={styles.fileStatus}>{file.status}</span>
                          <span className={styles.filePath}>{file.path}</span>
                          {file.additions !== undefined ||
                          file.deletions !== undefined ? (
                            <span className={styles.fileStats}>
                              +{file.additions ?? 0}/−{file.deletions ?? 0}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </>
          )}
        </>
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
              <GitBranch size={10} strokeWidth={2} aria-hidden /> {branchCount}
            </span>
            <span className={styles.badge}>
              <GitPullRequest size={10} strokeWidth={2} aria-hidden /> {prCount}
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
                    <Trash2 size={11} strokeWidth={2} aria-hidden />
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
                  <Trash2 size={11} strokeWidth={2} aria-hidden />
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
                    <X size={11} strokeWidth={2} aria-hidden />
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
