import { useEffect, useState } from 'react'
import type { CodeGraphFileFacts } from '@contracts/index'
import { useI18n } from '../../i18n'
import { useWorkbenchStore } from '../../state/workbenchStore'
import styles from './C4NodeDetailDrawer.module.css'

interface Props {
  path: string
}

export default function CodeGraphFactsSection({ path }: Props) {
  const { ts } = useI18n()
  const client = useWorkbenchStore((s) => s.client)
  const project = useWorkbenchStore((s) => s.project)
  const selectFile = useWorkbenchStore((s) => s.selectFile)
  const [facts, setFacts] = useState<CodeGraphFileFacts | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!project) return
    let cancelled = false
    setFacts(null)
    setError(null)
    void client
      .getCodeGraphFileFacts(project.projectId, path)
      .then((next) => {
        if (!cancelled) setFacts(next)
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : ts('map.c4Detail.codeFactsFailed'))
        }
      })
    return () => {
      cancelled = true
    }
  }, [client, path, project, ts])

  const status = facts?.status
  const statusLabel = !status
    ? ts('map.c4Detail.codeFactsLoading')
    : !status.enabled
      ? ts('map.c4Detail.codeFactsDisabled')
      : status.indexState === 'indexing'
        ? ts('map.c4Detail.codeFactsIndexing')
        : status.backend === 'legacy'
          ? ts('map.c4Detail.codeFactsLegacy')
          : facts?.stale
            ? ts('map.c4Detail.codeFactsStale')
            : ts('map.c4Detail.codeFactsReady')

  return (
    <section className={styles.section} data-testid="c4-detail-code-facts">
      <h3 className={styles.sectionTitle}>{ts('map.c4Detail.codeFacts')}</h3>
      <p className={styles.empty}>{statusLabel}</p>
      {error ? <p className={styles.empty}>{error}</p> : null}
      {facts && facts.symbols.length > 0 ? (
        <>
          <p className={styles.factLabel}>{ts('map.c4Detail.codeFactsSymbols')}</p>
          <ul className={styles.softList}>
            {facts.symbols.slice(0, 12).map((symbol) => (
              <li key={symbol.id} className={`${styles.softItem} ${styles.softItemMono}`}>
                {symbol.name} · {symbol.kind} · L{symbol.startLine}
                {symbol.exported ? '' : ` · ${ts('map.c4Detail.codeFactsLocal')}`}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {facts && facts.callers.length > 0 ? (
        <>
          <p className={styles.factLabel}>{ts('map.c4Detail.codeFactsCallers')}</p>
          <ul className={styles.softList}>
            {facts.callers.slice(0, 12).map((call) => (
              <li key={`${call.fromPath}:${call.fromName}:${call.fromLine}`}>
                <button
                  type="button"
                  className={styles.softItem}
                  onClick={() => void selectFile(call.fromPath)}
                >
                  {call.fromPath}:{call.fromLine} · {call.fromName}
                  {call.provenance === 'heuristic'
                    ? ` · ${ts('map.c4Detail.codeFactsHeuristic')}`
                    : ''}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {facts && (facts.cycles?.length ?? 0) > 0 ? (
        <>
          <p className={styles.factLabel}>{ts('map.c4Detail.codeFactsCycles')}</p>
          <ul className={styles.softList}>
            {(facts.cycles ?? []).slice(0, 6).map((group) => (
              <li key={group.join('|')} className={`${styles.softItem} ${styles.softItemMono}`}>
                {group.join(' ↔ ')}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {facts && facts.callees.length > 0 ? (
        <>
          <p className={styles.factLabel}>{ts('map.c4Detail.codeFactsCallees')}</p>
          <ul className={styles.softList}>
            {facts.callees.slice(0, 12).map((call) => (
              <li key={`${call.toPath}:${call.toName}:${call.toLine}`}>
                <button
                  type="button"
                  className={styles.softItem}
                  onClick={() => void selectFile(call.toPath)}
                >
                  {call.toPath}:{call.toLine} · {call.toName}
                  {call.provenance === 'heuristic'
                    ? ` · ${ts('map.c4Detail.codeFactsHeuristic')}`
                    : ''}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  )
}
