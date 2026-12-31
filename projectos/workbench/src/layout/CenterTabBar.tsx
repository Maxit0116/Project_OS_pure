import {
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import { X } from 'lucide-react'
import Icon from '../components/ui/Icon'
import { useI18n } from '../i18n'
import { countUnreadNotifications } from '../notifications/openReminderNotifications'
import { isPinnedCenterTab, type CenterTab } from '../state/centerTabs'
import { useNotificationCenterStore } from '../state/notificationCenterStore'
import { selectDiffReviewAttention } from '../state/pendingChangesDrawer'
import { useWorkbenchStore } from '../state/workbenchStore'
import { CENTER_TAB_META } from './centerTabMeta'
import styles from './CenterTabBar.module.css'

interface Props {
  mapBleed?: boolean
}

export default function CenterTabBar({ mapBleed }: Props) {
  const { ts } = useI18n()
  const openCenterTabs = useWorkbenchStore((s) => s.openCenterTabs)
  const centerTab = useWorkbenchStore((s) => s.centerTab)
  const openCenterTab = useWorkbenchStore((s) => s.openCenterTab)
  const closeCenterTab = useWorkbenchStore((s) => s.closeCenterTab)
  const reorderCenterTabs = useWorkbenchStore((s) => s.reorderCenterTabs)
  const flowStatus = useWorkbenchStore((s) => s.flowStatus)
  const refineLoading = useWorkbenchStore((s) => s.refineLoading)
  const diffAttention = useWorkbenchStore(selectDiffReviewAttention)
  const unreadReminders = useNotificationCenterStore((s) =>
    countUnreadNotifications(s.items),
  )

  const dragFromRef = useRef<number | null>(null)
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null)
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null)

  const agentFlowRunning = flowStatus === 'running' || refineLoading

  const onSelect = (tab: CenterTab) => {
    openCenterTab(tab)
  }

  const onClose = (event: ReactMouseEvent, tab: CenterTab) => {
    event.preventDefault()
    event.stopPropagation()
    closeCenterTab(tab)
  }

  const onAuxClick = (event: ReactMouseEvent, tab: CenterTab) => {
    // Middle mouse button
    if (event.button !== 1) return
    event.preventDefault()
    if (!isPinnedCenterTab(tab)) closeCenterTab(tab)
  }

  const onDragStart = (event: DragEvent, index: number) => {
    dragFromRef.current = index
    setDraggingIndex(index)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(index))
  }

  const onDragOver = (event: DragEvent, index: number) => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    if (dragOverIndex !== index) setDragOverIndex(index)
  }

  const onDrop = (event: DragEvent, toIndex: number) => {
    event.preventDefault()
    const fromIndex = dragFromRef.current
    dragFromRef.current = null
    setDragOverIndex(null)
    setDraggingIndex(null)
    if (fromIndex == null || fromIndex === toIndex) return
    reorderCenterTabs(fromIndex, toIndex)
  }

  const onDragEnd = () => {
    dragFromRef.current = null
    setDragOverIndex(null)
    setDraggingIndex(null)
  }

  return (
    <div
      className={`${styles.bar} ${mapBleed ? styles.mapBleed : ''}`}
      role="tablist"
      aria-orientation="horizontal"
      data-center-tab-bar=""
      data-zone-interactive=""
    >
      {openCenterTabs.map((tab, index) => {
        const meta = CENTER_TAB_META[tab]
        const active = centerTab === tab
        const pinned = isPinnedCenterTab(tab)
        const label = ts(meta.labelKey)
        let status: ReactNode = null
        if (tab === 'reminder-graph' && unreadReminders > 0) {
          status = (
            <span className={`${styles.status} ${styles.badge}`} aria-label={String(unreadReminders)}>
              {unreadReminders > 99 ? '99+' : unreadReminders}
            </span>
          )
        } else if (tab === 'agent-flow' && agentFlowRunning) {
          status = <span className={`${styles.status} ${styles.pulse}`} aria-hidden />
        } else if (tab === 'code' && diffAttention) {
          status = <span className={`${styles.status} ${styles.diffDot}`} aria-hidden />
        }

        return (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={active}
            data-center-tab={tab}
            data-pinned={pinned ? 'true' : 'false'}
            className={[
              styles.tab,
              active ? styles.tabActive : '',
              draggingIndex === index ? styles.tabDragging : '',
              dragOverIndex === index ? styles.tabDropTarget : '',
            ]
              .filter(Boolean)
              .join(' ')}
            draggable
            onClick={() => onSelect(tab)}
            onAuxClick={(event) => onAuxClick(event, tab)}
            onDragStart={(event) => onDragStart(event, index)}
            onDragOver={(event) => onDragOver(event, index)}
            onDrop={(event) => onDrop(event, index)}
            onDragEnd={onDragEnd}
          >
            <span className={styles.icon}>
              <Icon name={meta.icon} size="sm" />
            </span>
            <span className={styles.label}>{label}</span>
            {status}
            {!pinned ? (
              <span
                role="button"
                tabIndex={-1}
                className={styles.close}
                aria-label={ts('centerTabs.closeTabAria', { label })}
                title={ts('centerTabs.closeTab')}
                data-center-tab-close={tab}
                onClick={(event) => onClose(event, tab)}
              >
                <X size={12} strokeWidth={1.75} aria-hidden />
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
