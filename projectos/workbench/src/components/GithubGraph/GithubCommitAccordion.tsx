import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, Undo2 } from 'lucide-react'
import type {
  WorkspaceGitCheckRun,
  WorkspaceGitCommitDetail,
} from '@contracts/index'
import { useI18n } from '../../i18n'
import type { GithubSwimlaneRow } from './buildGithubSwimlaneModel'
import {
  commitMessageBody,
  diffLineKind,
  resolveParentChips,
  splitFilePath,
} from './commitAccordionModel'
import styles from './GithubCommitAccordion.module.css'
import { swimlaneLaneColor } from './swimlaneRailPath'

type AccordionTab = 'files' | 'changes'

/** Render cap for very large patches; the contract already truncates at 200k chars. */
const MAX_PATCH_LINES = 4_000

type Props = {
  /** The selected commit row (the accordion is only rendered for it). */
  row: GithubSwimlaneRow
  /** All loaded rows — used to resolve parent chips into jump targets. */
  rows: readonly GithubSwimlaneRow[]
  commitDetail: WorkspaceGitCommitDetail | null
  checkRuns: WorkspaceGitCheckRun[]
  loading: boolean
  onJumpToSha: (sha: string) => void
  onSafeRevert?: (() => void) | undefined
}

function fileStatusLetter(status: string): string {
  return status.trim().charAt(0).toUpperCase() || '?'
}

function fileStatusClass(letter: string): string {
  if (letter === 'A') return styles.statusAdded ?? ''
  if (letter === 'D') return styles.statusDeleted ?? ''
  if (letter === 'R' || letter === 'C') return styles.statusRenamed ?? ''
  return styles.statusModified ?? ''
}

/**
 * Inline commit detail that opens directly under the clicked History row.
 * Its height is whatever its content needs (message body, parents, checks,
 * a capped file list / diff) — the parent measures it and opens a matching
 * gap in the graph column so lanes keep running through.
 */
export default function GithubCommitAccordion({
  row,
  rows,
  commitDetail,
  checkRuns,
  loading,
  onJumpToSha,
  onSafeRevert,
}: Props) {
  const { ts } = useI18n()
  const [tab, setTab] = useState<AccordionTab>('files')
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      if (copiedTimer.current !== undefined) {
        window.clearTimeout(copiedTimer.current)
      }
    },
    [],
  )

  // The detail request is keyed by selection; ignore a response that belongs to
  // a previously selected commit so the accordion never shows mismatched data.
  const detail =
    commitDetail?.commit &&
    row.sha &&
    commitDetail.commit.sha !== row.sha &&
    !commitDetail.commit.sha.startsWith(row.sha) &&
    !row.sha.startsWith(commitDetail.commit.sha)
      ? null
      : commitDetail
  const detailCommit = detail?.ok ? detail.commit : undefined
  const files = useMemo(
    () => (detail?.ok ? (detail.files ?? []) : []),
    [detail],
  )

  const parentShas = detailCommit?.parentShas ?? row.parentShas
  const parents = useMemo(
    () => resolveParentChips(parentShas, rows),
    [parentShas, rows],
  )
  const body = commitMessageBody(detailCommit?.message)
  const shortSha = row.sha ? row.sha.slice(0, 7) : ''

  const patchLines = useMemo(() => {
    const patch = detail?.ok ? detail.patch : undefined
    if (!patch) return null
    const lines = patch.split('\n')
    return {
      lines:
        lines.length > MAX_PATCH_LINES ? lines.slice(0, MAX_PATCH_LINES) : lines,
      capped: lines.length > MAX_PATCH_LINES,
    }
  }, [detail])

  async function copySha() {
    if (!row.sha) return
    try {
      await navigator.clipboard.writeText(row.sha)
      setCopied(true)
      if (copiedTimer.current !== undefined) {
        window.clearTimeout(copiedTimer.current)
      }
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1_400)
    } catch {
      /* clipboard unavailable — ignore */
    }
  }

  const hasFacts = Boolean(body) || parents.length > 0 || checkRuns.length > 0

  return (
    <section
      className={styles.accordion}
      style={{ ['--accordion-lane' as string]: swimlaneLaneColor(row.layout.lane) }}
      aria-label={ts('chat.githubGraph.detailDrawerLabel')}
      data-commit-accordion=""
    >
      {detail && !detail.ok ? (
        <p className={styles.error}>
          {detail.message || ts('chat.githubGraph.detailLoadFailed')}
        </p>
      ) : null}

      {loading && !detail ? (
        <p className={styles.note}>{ts('chat.githubGraph.loading')}</p>
      ) : null}

      {detail?.ok && hasFacts ? (
        <div className={styles.facts}>
          {body ? <pre className={styles.messageBody}>{body}</pre> : null}
          {parents.length > 0 ? (
            <div className={styles.factRow}>
              <span className={styles.factLabel}>
                {ts('chat.githubGraph.detailParents')}
              </span>
              <span className={styles.chips}>
                {parents.map((parent) =>
                  parent.inWindow ? (
                    <button
                      key={parent.sha}
                      type="button"
                      className={styles.chip}
                      title={ts('chat.githubGraph.detailParentJump').replace(
                        '{sha}',
                        parent.short,
                      )}
                      onClick={() => onJumpToSha(parent.sha)}
                    >
                      <code>{parent.short}</code>
                      {parent.subject ? (
                        <span className={styles.chipSubject}>
                          {parent.subject}
                        </span>
                      ) : null}
                    </button>
                  ) : (
                    <span
                      key={parent.sha}
                      className={`${styles.chip} ${styles.chipInert}`}
                      title={ts('chat.githubGraph.detailParentOutside')}
                    >
                      <code>{parent.short}</code>
                    </span>
                  ),
                )}
              </span>
            </div>
          ) : null}
          {checkRuns.length > 0 ? (
            <div className={styles.factRow}>
              <span className={styles.factLabel}>
                {ts('chat.githubGraph.detailChecks')}
              </span>
              <span className={styles.chips}>
                {checkRuns.map((run) => (
                  <span key={run.id} className={styles.badge}>
                    {run.name}: {run.conclusion ?? run.status}
                  </span>
                ))}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={styles.toolbar}>
        {detail?.ok ? (
          <div className={styles.tabs} role="tablist">
            {(
              [
                [
                  'files',
                  `${ts('chat.githubGraph.detailTabFiles')}${files.length > 0 ? ` · ${files.length}` : ''}`,
                ],
                ['changes', ts('chat.githubGraph.detailTabChanges')],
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
            {detail.patchTruncated ? (
              <span className={styles.truncated}>
                {ts('chat.githubGraph.detailPatchTruncated')}
              </span>
            ) : null}
          </div>
        ) : (
          <span />
        )}
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.textButton}
            aria-label={ts('chat.githubGraph.detailCopySha')}
            title={ts('chat.githubGraph.detailCopySha')}
            onClick={() => void copySha()}
          >
            {copied ? (
              <Check size={12} strokeWidth={1.75} aria-hidden />
            ) : (
              <Copy size={12} strokeWidth={1.75} aria-hidden />
            )}
            <code>{shortSha}</code>
          </button>
          {onSafeRevert ? (
            <button
              type="button"
              className={styles.textButton}
              onClick={onSafeRevert}
            >
              <Undo2 size={12} strokeWidth={1.75} aria-hidden />
              {ts('chat.githubGraph.menuSafeRevert')}
            </button>
          ) : null}
        </div>
      </div>

      {detail?.ok ? (
        <div className={styles.panel} role="tabpanel">
          {tab === 'files' ? (
            files.length === 0 ? (
              <p className={styles.note}>
                {ts('chat.githubGraph.detailNoFiles')}
              </p>
            ) : (
              <ul className={styles.fileList}>
                {files.map((file) => {
                  const letter = fileStatusLetter(file.status)
                  const { dir, name } = splitFilePath(file.path)
                  return (
                    <li
                      key={`${file.status}:${file.path}`}
                      className={styles.fileRow}
                    >
                      <span
                        className={`${styles.fileStatus} ${fileStatusClass(letter)}`}
                        title={file.status}
                      >
                        {letter}
                      </span>
                      <span className={styles.filePath} title={file.path}>
                        {dir ? (
                          <span className={styles.fileDir}>{dir}</span>
                        ) : null}
                        <span className={styles.fileName}>{name}</span>
                        {file.previousPath ? (
                          <span className={styles.fileDir}>
                            {' '}
                            ← {file.previousPath}
                          </span>
                        ) : null}
                      </span>
                      {file.additions !== undefined ||
                      file.deletions !== undefined ? (
                        <span className={styles.stats}>
                          <span className={styles.plus}>
                            +{file.additions ?? 0}
                          </span>
                          <span className={styles.minus}>
                            −{file.deletions ?? 0}
                          </span>
                        </span>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            )
          ) : patchLines ? (
            <pre className={styles.patch}>
              {patchLines.lines.map((line, index) => (
                <span
                  // eslint-disable-next-line react/no-array-index-key
                  key={index}
                  className={`${styles.diffLine} ${styles[`diff_${diffLineKind(line)}`] ?? ''}`}
                >
                  {line === '' ? ' ' : line}
                </span>
              ))}
              {patchLines.capped ? (
                <span className={styles.diffLine}>
                  … {ts('chat.githubGraph.detailPatchTruncated')}
                </span>
              ) : null}
            </pre>
          ) : (
            <p className={styles.note}>{ts('chat.githubGraph.detailNoPatch')}</p>
          )}
        </div>
      ) : null}
    </section>
  )
}
