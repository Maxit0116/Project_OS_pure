import { ChevronRight, MessageSquare } from 'lucide-react'
import { useI18n } from '../../i18n'
import { nestedAncestors, type NestedIndex } from './sessionGraphNested'
import { railSessionKey, sessionRailTitle } from './sessionRailTreeModel'
import styles from './SessionRailTree.module.css'

interface Props {
  graphId: string
  index: NestedIndex
  roots: string[]
  allowed?: ReadonlySet<string>
  visible?: ReadonlySet<string> | null
  selectedId: string | null
  chatSessionId: string | null
  searching: boolean
  isExpanded: (key: string, defaultValue: boolean) => boolean
  onToggle: (key: string, expanded: boolean) => void
  onOpen: (graphId: string, sessionId: string) => void
}

export default function SessionRailTree(props: Props) {
  const { graphId, index, roots, allowed, visible, selectedId, chatSessionId, searching } = props
  const { ts } = useI18n()
  const untitled = ts('chat.history.untitled')
  const ancestors = new Set(selectedId ? nestedAncestors(index, selectedId).slice(0, -1) : [])

  const renderNodes = (ids: string[], depth: number) => {
    const shown = ids.filter((id) => (!allowed || allowed.has(id)) && (!visible || visible.has(id)))
    if (shown.length === 0) return null
    return (
      <ul className={styles.list} role="group">
        {shown.map((id) => {
          const node = index.byId.get(id)!
          const children = (index.children.get(id) ?? [])
            .map((child) => child.id)
            .filter((child) => (!allowed || allowed.has(child)) && (!visible || visible.has(child)))
          const key = railSessionKey(graphId, id)
          const expanded = children.length > 0 && (searching || props.isExpanded(key, depth === 0))
          const title = sessionRailTitle(node, untitled)
          const selected = selectedId === id
          const aggregate = index.aggregates.get(id)
          const status = expanded || children.length === 0
            ? node.status
            : aggregate?.status ?? node.status
          const path = nestedAncestors(index, id)
            .map((ancestor) => sessionRailTitle(index.byId.get(ancestor)!, untitled))
            .join(' › ')
          const statusLabel = status !== 'idle' ? ts(`chat.sessionGraph.status.${status}`) : ''
          const chatOpen = chatSessionId === id && !selected

          return (
            <li key={id} className={styles.branch}>
              <div
                className={`${styles.row} ${selected ? styles.selected : ''} ${
                  ancestors.has(id) ? styles.ancestor : ''
                }`}
                data-rail-session-row={id}
              >
                {children.length > 0 ? (
                  <button
                    type="button"
                    className={styles.toggle}
                    data-session-drag-ignore=""
                    data-rail-toggle=""
                    aria-expanded={expanded}
                    aria-label={ts(expanded ? 'chat.sessionGraph.railTree.collapse' : 'chat.sessionGraph.railTree.expand', { title })}
                    title={ts(expanded ? 'chat.sessionGraph.railTree.collapse' : 'chat.sessionGraph.railTree.expand', { title })}
                    onClick={() => props.onToggle(key, !expanded)}
                    disabled={searching}
                  >
                    <ChevronRight size={12} className={expanded ? styles.chevronOpen : styles.chevron} aria-hidden />
                  </button>
                ) : (
                  <span className={styles.leaf} aria-hidden>
                    <span />
                  </span>
                )}
                <button
                  type="button"
                  className={styles.session}
                  data-rail-nav=""
                  data-rail-session={id}
                  data-rail-depth={depth}
                  aria-current={selected ? 'true' : undefined}
                  aria-label={title}
                  title={[path, statusLabel, chatOpen ? ts('chat.sessionGraph.railTree.chatOpen') : '']
                    .filter(Boolean)
                    .join('\n')}
                  onClick={() => props.onOpen(graphId, id)}
                >
                  <span className={styles.title}>{title}</span>
                  {chatOpen ? (
                    <MessageSquare
                      size={12}
                      className={styles.chat}
                      aria-label={ts('chat.sessionGraph.railTree.chatOpen')}
                    />
                  ) : null}
                  {!expanded && children.length > 0 ? (
                    <span
                      className={styles.count}
                      title={ts('chat.sessionGraph.railTree.descendants', {
                        count: (aggregate?.count ?? 1) - 1,
                      })}
                    >
                      {(aggregate?.count ?? 1) - 1}
                    </span>
                  ) : null}
                  {status !== 'idle' ? (
                    <span
                      className={`${styles.status} ${styles[status]}`}
                      role="img"
                      aria-label={statusLabel}
                    />
                  ) : null}
                </button>
              </div>
              {expanded ? (
                <div className={depth >= 5 ? styles.deepChildren : styles.children}>
                  {renderNodes(children, depth + 1)}
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
    )
  }

  return <>{renderNodes(roots, 0)}</>
}
