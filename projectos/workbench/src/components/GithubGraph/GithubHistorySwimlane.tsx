import { useMemo, useState } from 'react'
import type {
  GithubHistoryScope,
  GithubHistoryWindow,
  WorkspaceGitCheckRun,
  WorkspaceGitCommitDetail,
} from '@contracts/index'
import { useI18n } from '../../i18n'
import type { GithubSwimlaneModel, GithubSwimlaneRow } from './buildGithubSwimlaneModel'
import GithubGraphDetailPanel from './GithubGraphDetailPanel'
import styles from './GithubHistorySwimlane.module.css'
import SwimlaneGraphCanvas from './SwimlaneGraphCanvas'
import {
  buildSwimlaneActivitySeries,
  changeBarWidths,
  gravatarUrl,
  rowMatchesSwimlaneFilter,
} from './swimlaneHistoryChrome'
import {
  SWIMLANE_ROW_H,
  authorInitials,
  swimlaneGraphWidth,
  swimlaneLaneColor,
} from './swimlaneRailPath'

type Props = {
  scope: GithubHistoryScope
  model: GithubSwimlaneModel
  selectedSha: string | null
  onSelectSha: (sha: string | null) => void
  onWindowChange: (window: GithubHistoryWindow) => void
  onToggleFirstParent: () => void
  onBack: () => void
  commitDetail: WorkspaceGitCommitDetail | null
  checkRuns: WorkspaceGitCheckRun[]
  detailLoading: boolean
  onSafeRevert?: () => void
  enableGravatar?: boolean
}

function relativeTime(iso: string | undefined, fallback: string): string {
  if (!iso) return fallback
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return iso
  const delta = Date.now() - then
  const mins = Math.round(delta / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 48) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 60) return `${days}d ago`
  return iso.slice(0, 10)
}

function RefPill({ label, lane }: { label: string; lane: number }) {
  const color = swimlaneLaneColor(lane)
  return (
    <span
      className={styles.pill}
      style={{
        background: `color-mix(in srgb, ${color} 14%, var(--tech-bg-muted))`,
        color: `color-mix(in srgb, ${color} 70%, var(--tech-text-primary))`,
        boxShadow: `inset 2px 0 0 ${color}`,
      }}
    >
      {label}
    </span>
  )
}

function ChangeCell({
  additions,
  deletions,
}: {
  additions?: number
  deletions?: number
}) {
  const has =
    typeof additions === 'number' || typeof deletions === 'number'
  if (!has) {
    return <span className={styles.changeEmpty}>—</span>
  }
  const add = additions ?? 0
  const del = deletions ?? 0
  const { addPct, delPct } = changeBarWidths(add, del)
  return (
    <span className={styles.changeCell} title={`+${add} / −${del}`}>
      <span className={styles.changeBar} aria-hidden>
        <span className={styles.changeAdd} style={{ width: `${addPct}%` }} />
        <span className={styles.changeDel} style={{ width: `${delPct}%` }} />
      </span>
      <span className={styles.changeNums}>
        <span className={styles.changePlus}>+{add}</span>
        <span className={styles.changeMinus}>−{del}</span>
      </span>
    </span>
  )
}

function AuthorAvatar({
  row,
  enableGravatar,
}: {
  row: GithubSwimlaneRow
  enableGravatar: boolean
}) {
  const [imgFailed, setImgFailed] = useState(false)
  const color = swimlaneLaneColor(row.layout.lane)
  const initials = authorInitials(row.authorName)
  const showImg =
    enableGravatar && Boolean(row.authorEmail) && !imgFailed

  return (
    <span
      className={styles.authorAvatar}
      style={{ borderColor: color, color }}
      aria-hidden
    >
      {showImg ? (
        <img
          className={styles.authorAvatarImg}
          src={gravatarUrl(row.authorEmail!, 36)}
          alt=""
          width={18}
          height={18}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
        />
      ) : (
        initials
      )}
    </span>
  )
}

function ActivityStrip({
  buckets,
  label,
}: {
  buckets: ReturnType<typeof buildSwimlaneActivitySeries>
  label: string
}) {
  if (buckets.length === 0) return null
  const max = Math.max(1, ...buckets.map((b) => b.count))
  const w = Math.max(buckets.length * 3, 48)
  const h = 22
  const points = buckets
    .map((b, i) => {
      const x = (i / Math.max(1, buckets.length - 1)) * (w - 2) + 1
      const y = h - 2 - (b.count / max) * (h - 6)
      return `${x},${y}`
    })
    .join(' ')

  return (
    <div className={styles.activityStrip} title={label} aria-label={label}>
      <svg
        className={styles.activitySvg}
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        aria-hidden
      >
        <polyline
          points={points}
          fill="none"
          stroke="color-mix(in srgb, var(--tech-accent) 55%, var(--tech-text-secondary))"
          strokeWidth={1.25}
          strokeLinejoin="round"
          strokeLinecap="round"
          opacity={0.85}
        />
      </svg>
    </div>
  )
}

export default function GithubHistorySwimlane({
  scope,
  model,
  selectedSha,
  onSelectSha,
  onWindowChange,
  onToggleFirstParent,
  onBack,
  commitDetail,
  checkRuns,
  detailLoading,
  onSafeRevert,
  enableGravatar = true,
}: Props) {
  const { ts } = useI18n()
  const [filterQuery, setFilterQuery] = useState('')

  const scopeLabel = useMemo(() => {
    if (scope.sourceKind === 'pr' && scope.prNumber) {
      return `PR #${scope.prNumber}`
    }
    if (scope.branchRefs.length === 1) return scope.branchRefs[0]
    if (scope.branchRefs.length > 1) {
      return `${scope.branchRefs.length} branches`
    }
    return scope.sourceId
  }, [scope])

  const activityBuckets = useMemo(
    () =>
      buildSwimlaneActivitySeries(
        model.rows.map((row) => row.authoredAt),
      ),
    [model.rows],
  )

  const graphWidth = swimlaneGraphWidth(model.layout.laneCount)
  const filterActive = filterQuery.trim().length > 0
  const matchCount = useMemo(() => {
    if (!filterActive) return model.rows.length
    return model.rows.filter((row) =>
      rowMatchesSwimlaneFilter(row, filterQuery),
    ).length
  }, [filterActive, filterQuery, model.rows])

  if (model.emptyReason || model.rows.length === 0) {
    return (
      <div className={styles.root}>
        <div className={styles.toolbar}>
          <span className={styles.scopeChip}>{scopeLabel}</span>
          <span className={styles.orderHint}>
            {ts('chat.githubGraph.swimlaneTopoHint')}
          </span>
        </div>
        <div className={styles.empty}>
          <p>{model.emptyMessage ?? ts('chat.githubGraph.historyEmpty')}</p>
          <div className={styles.emptyActions}>
            <button type="button" className={styles.toolButton} onClick={onBack}>
              {ts('chat.githubGraph.navBack')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  const windowKind = scope.window.kind

  return (
    <div className={styles.root}>
      <div className={styles.toolbar}>
        <span className={styles.scopeChip} title={scope.branchRefs.join(', ')}>
          {scopeLabel}
        </span>
        <div
          className={styles.toolbarGroup}
          role="group"
          aria-label={ts('chat.githubGraph.swimlaneWindow')}
        >
          <button
            type="button"
            className={`${styles.toolButton}${windowKind === 'commit-cap' ? ` ${styles.toolButtonActive}` : ''}`}
            onClick={() =>
              onWindowChange({
                kind: 'commit-cap',
                commitCap: scope.window.commitCap,
              })
            }
          >
            {ts('chat.githubGraph.swimlaneWindowCap').replace(
              '{n}',
              String(scope.window.commitCap),
            )}
          </button>
          <button
            type="button"
            className={`${styles.toolButton}${windowKind === 'since-days' ? ` ${styles.toolButtonActive}` : ''}`}
            onClick={() =>
              onWindowChange({
                kind: 'since-days',
                commitCap: scope.window.commitCap,
                sinceDays: scope.window.sinceDays ?? 14,
              })
            }
          >
            {ts('chat.githubGraph.swimlaneWindowDays')}
          </button>
          <button
            type="button"
            className={`${styles.toolButton}${windowKind === 'since-fork' ? ` ${styles.toolButtonActive}` : ''}`}
            onClick={() =>
              onWindowChange({
                kind: 'since-fork',
                commitCap: scope.window.commitCap,
              })
            }
          >
            {ts('chat.githubGraph.swimlaneWindowFork')}
          </button>
        </div>
        <button
          type="button"
          className={`${styles.toolButton}${scope.firstParentOnly ? ` ${styles.toolButtonActive}` : ''}`}
          onClick={onToggleFirstParent}
        >
          {ts('chat.githubGraph.swimlaneFirstParent')}
        </button>
        <label className={styles.filterField}>
          <span className={styles.srOnly}>
            {ts('chat.githubGraph.swimlaneFilter')}
          </span>
          <input
            className={styles.filterInput}
            type="search"
            value={filterQuery}
            onChange={(event) => setFilterQuery(event.target.value)}
            placeholder={ts('chat.githubGraph.swimlaneFilterPlaceholder')}
            spellCheck={false}
          />
        </label>
        <ActivityStrip
          buckets={activityBuckets}
          label={ts('chat.githubGraph.swimlaneActivity')}
        />
        <span className={styles.orderHint}>
          {filterActive
            ? ts('chat.githubGraph.swimlaneFilterCount')
                .replace('{n}', String(matchCount))
                .replace('{total}', String(model.rows.length))
            : ts('chat.githubGraph.swimlaneTopoHint')}
        </span>
      </div>

      <div className={styles.body}>
        <div className={styles.listPane}>
          <table
            className={styles.table}
            style={{ ['--swim-graph-w' as string]: `${graphWidth}px` }}
          >
            <colgroup>
              <col style={{ width: graphWidth }} />
              <col />
              <col style={{ width: 96 }} />
              <col style={{ width: 132 }} />
              <col style={{ width: 72 }} />
              <col style={{ width: 88 }} />
            </colgroup>
            <thead>
              <tr>
                <th className={`${styles.th} ${styles.thGraph}`}>
                  {ts('chat.githubGraph.swimlaneColGraph')}
                </th>
                <th className={`${styles.th} ${styles.thSubject}`}>
                  {ts('chat.githubGraph.swimlaneColSubject')}
                </th>
                <th className={`${styles.th} ${styles.thChange}`}>
                  {ts('chat.githubGraph.swimlaneColChange')}
                </th>
                <th className={`${styles.th} ${styles.thAuthor}`}>
                  {ts('chat.githubGraph.swimlaneColAuthor')}
                </th>
                <th className={`${styles.th} ${styles.thSha}`}>
                  {ts('chat.githubGraph.swimlaneColSha')}
                </th>
                <th className={`${styles.th} ${styles.thTime}`}>
                  {ts('chat.githubGraph.swimlaneColTime')}
                </th>
              </tr>
            </thead>
            <tbody>
              {model.rows.map((row, rowIndex) => {
                const selected =
                  row.kind === 'commit' && row.sha === selectedSha
                const matched = rowMatchesSwimlaneFilter(row, filterQuery)
                return (
                  <tr
                    key={row.id}
                    className={`${styles.row}${selected ? ` ${styles.rowSelected}` : ''}${row.highlighted ? ` ${styles.rowHighlighted}` : ''}${filterActive && !matched ? ` ${styles.rowDimmed}` : ''}`}
                    style={{ height: SWIMLANE_ROW_H }}
                    onClick={() => {
                      if (filterActive && !matched) return
                      if (row.kind === 'commit' && row.sha) onSelectSha(row.sha)
                      else onSelectSha(null)
                    }}
                  >
                    <td className={`${styles.td} ${styles.graphCell}`}>
                      {rowIndex === 0 ? (
                        <div
                          className={styles.graphCanvasWrap}
                          style={{
                            width: graphWidth,
                            height: model.rows.length * SWIMLANE_ROW_H,
                          }}
                        >
                          <SwimlaneGraphCanvas
                            rows={model.rows}
                            laneCount={model.layout.laneCount}
                            selectedSha={selectedSha}
                            enableGravatar={enableGravatar}
                          />
                        </div>
                      ) : null}
                    </td>
                    <td className={styles.td}>
                      <span className={styles.subject}>
                        {row.kind === 'wip' ? (
                          <span className={`${styles.pill} ${styles.pillWip}`}>
                            WIP
                          </span>
                        ) : null}
                        {row.refLabels.map((label) => (
                          <RefPill
                            key={label}
                            label={label}
                            lane={row.layout.lane}
                          />
                        ))}
                        {row.prBadges.map((number) => (
                          <span
                            key={`pr-${number}`}
                            className={`${styles.pill} ${styles.pillPr}`}
                          >
                            #{number}
                          </span>
                        ))}
                        <span className={styles.subjectText}>{row.subject}</span>
                      </span>
                    </td>
                    <td className={`${styles.td} ${styles.tdChange}`}>
                      {row.kind === 'wip' ? (
                        <span className={styles.changeEmpty}>—</span>
                      ) : (
                        <ChangeCell
                          additions={row.additions}
                          deletions={row.deletions}
                        />
                      )}
                    </td>
                    <td className={`${styles.td} ${styles.tdMuted}`}>
                      <span className={styles.authorCell}>
                        {row.kind === 'commit' ? (
                          <AuthorAvatar
                            row={row}
                            enableGravatar={enableGravatar}
                          />
                        ) : null}
                        <span className={styles.authorName}>
                          {row.authorName ?? '—'}
                        </span>
                      </span>
                    </td>
                    <td
                      className={`${styles.td} ${styles.tdMuted} ${styles.tdSha}`}
                    >
                      {row.sha ? row.sha.slice(0, 7) : '—'}
                    </td>
                    <td className={`${styles.td} ${styles.tdMuted}`}>
                      {row.kind === 'wip'
                        ? '—'
                        : relativeTime(row.authoredAt, '—')}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {model.truncated ? (
            <div className={styles.capNote}>
              {ts('chat.githubGraph.historyTruncated').replace(
                '{n}',
                String(scope.window.commitCap),
              )}
            </div>
          ) : null}
        </div>

        <div className={styles.detailPane}>
          {selectedSha ? (
            <GithubGraphDetailPanel
              kind="commit"
              commitDetail={commitDetail}
              checkRuns={checkRuns}
              loading={detailLoading}
              docked
              onSafeRevert={onSafeRevert}
            />
          ) : (
            <div className={styles.empty}>
              <p>{ts('chat.githubGraph.detailHint')}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
