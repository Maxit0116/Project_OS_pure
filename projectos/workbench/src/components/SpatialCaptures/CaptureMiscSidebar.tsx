import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react'
import {
  Folder,
  FolderOpen,
  Inbox,
  LayoutGrid,
  MoreHorizontal,
  Plus,
} from 'lucide-react'
import { partitionSpatialCaptures } from '@contracts/spatial-capture-session'
import { useI18n } from '../../i18n'
import { useSpatialCaptureStore } from '../../state/spatialCaptureStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import CaptureCardContextMenu, {
  type CaptureCardContextMenuState,
} from './CaptureCardContextMenu'
import { useCaptureFolderDnD } from './CaptureFolderDnDContext'
import dndStyles from './CaptureFolderDnD.module.css'
import styles from './CaptureMiscSidebar.module.css'

export default function CaptureMiscSidebar() {
  const { ts } = useI18n()
  const projectId = useWorkbenchStore((s) => s.project?.projectId)
  const heads = useSpatialCaptureStore((s) => s.heads)
  const folders = useSpatialCaptureStore((s) => s.folders)
  const activities = useSpatialCaptureStore((s) => s.activities)
  const activeView = useSpatialCaptureStore((s) => s.activeView)
  const loadHeads = useSpatialCaptureStore((s) => s.loadHeads)
  const setActiveView = useSpatialCaptureStore((s) => s.setActiveView)
  const {
    drag,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    consumeClickSuppression,
    isDropActive,
    openNewFolderDialog,
    openRenameFolderDialog,
    openMergeFoldersDialog,
    dissolveFolder,
    confirmDeleteFolder,
  } = useCaptureFolderDnD()

  const [menu, setMenu] = useState<CaptureCardContextMenuState | null>(null)

  useEffect(() => {
    void loadHeads()
  }, [loadHeads, projectId])

  const partitioned = useMemo(
    () => partitionSpatialCaptures(heads, folders),
    [heads, folders],
  )

  const workingCount = useMemo(
    () => heads.filter((head) => (activities[head.id]?.workingCount ?? 0) > 0).length,
    [activities, heads],
  )

  const folderWorkingMap = useMemo(() => {
    const map: Record<string, number> = {}
    for (const folder of folders) {
      let count = 0
      for (const id of folder.memberSessionIds) {
        count += activities[id]?.workingCount ?? 0
      }
      if (count > 0) map[folder.id] = count
    }
    return map
  }, [activities, folders])

  const ungroupedDropActive = isDropActive('ungrouped')
  const showWorkingNav = workingCount > 0 || activeView.kind === 'working'

  function openFolderMenu(event: ReactMouseEvent, folderId: string) {
    event.preventDefault()
    event.stopPropagation()
    setMenu({
      kind: 'folder',
      folderId,
      x: event.clientX,
      y: event.clientY,
    })
  }

  return (
    <nav
      className={styles.nav}
      data-tour="capture-misc-body"
      aria-label={ts('spatialCaptures.title')}
    >
      <div className={styles.group}>
        <button
          type="button"
          className={`${styles.item} ${activeView.kind === 'all' ? styles.itemActive : ''}`}
          aria-current={activeView.kind === 'all' ? 'page' : undefined}
          onClick={() => setActiveView({ kind: 'all' })}
        >
          <LayoutGrid size={14} className={styles.icon} aria-hidden />
          <span className={styles.label}>{ts('spatialCaptures.navAll')}</span>
          <span className={styles.count}>{heads.length}</span>
        </button>

        <button
          type="button"
          className={`${styles.item} ${activeView.kind === 'ungrouped' ? styles.itemActive : ''} ${ungroupedDropActive ? dndStyles.dropActiveStrong : ''}`}
          aria-current={activeView.kind === 'ungrouped' ? 'page' : undefined}
          data-capture-drop="ungrouped"
          onClick={() => setActiveView({ kind: 'ungrouped' })}
        >
          <Inbox size={14} className={styles.icon} aria-hidden />
          <span className={styles.label}>{ts('spatialCaptures.navUngrouped')}</span>
          <span className={styles.count}>{partitioned.misc.length}</span>
        </button>

        {showWorkingNav ? (
          <button
            type="button"
            className={`${styles.item} ${activeView.kind === 'working' ? styles.itemActive : ''}`}
            aria-current={activeView.kind === 'working' ? 'page' : undefined}
            onClick={() => setActiveView({ kind: 'working' })}
          >
            <span className={styles.workingDotWrap} aria-hidden>
              <span className={styles.workingDot} />
            </span>
            <span className={styles.label}>{ts('spatialCaptures.navWorking')}</span>
            <span className={styles.count}>{workingCount}</span>
          </button>
        ) : null}
      </div>

      <div className={styles.divider} role="separator" />

      <div className={styles.sectionHeader}>
        <span className={styles.sectionTitle}>
          {ts('spatialCaptures.navFolders')}
        </span>
        <button
          type="button"
          className={styles.addBtn}
          aria-label={ts('spatialCaptures.newFolder')}
          title={ts('spatialCaptures.newFolder')}
          onClick={() => openNewFolderDialog()}
        >
          <Plus size={14} aria-hidden />
        </button>
      </div>

      {partitioned.folders.length === 0 ? (
        <p className={styles.empty}>{ts('spatialCaptures.navFoldersEmpty')}</p>
      ) : (
        <ul className={styles.list}>
          {partitioned.folders.map((folder) => {
            const active =
              activeView.kind === 'folder' && activeView.folderId === folder.id
            const dropActive = isDropActive('folder', folder.id)
            const lifting =
              drag?.source === 'folder' && drag.folderId === folder.id
            const isWorking = (folderWorkingMap[folder.id] ?? 0) > 0
            return (
              <li
                key={folder.id}
                className={`${styles.folderRow} ${dropActive ? dndStyles.dropActiveStrong : ''} ${lifting ? styles.lifting : ''}`}
                data-capture-drop="folder"
                data-folder-id={folder.id}
                onPointerDown={(event) =>
                  onPointerDown(event, {
                    folderId: folder.id,
                    title: folder.name,
                    source: 'folder',
                  })
                }
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onContextMenu={(event) => openFolderMenu(event, folder.id)}
              >
                <button
                  type="button"
                  className={`${styles.item} ${active ? styles.itemActive : ''}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => {
                    if (consumeClickSuppression()) return
                    setActiveView({ kind: 'folder', folderId: folder.id })
                  }}
                  onDoubleClick={() => openRenameFolderDialog(folder.id)}
                >
                  {active ? (
                    <FolderOpen size={14} className={styles.icon} aria-hidden />
                  ) : (
                    <Folder size={14} className={styles.icon} aria-hidden />
                  )}
                  <span className={styles.label}>{folder.name}</span>
                  {isWorking ? (
                    <span
                      className={styles.workingDotInline}
                      aria-label={ts('spatialCaptures.activityWorking')}
                    />
                  ) : null}
                  <span className={styles.count}>
                    {folder.memberSessionIds.length}
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.moreBtn}
                  data-capture-drag-ignore=""
                  aria-label={ts('spatialCaptures.moreActions')}
                  onClick={(event) => openFolderMenu(event, folder.id)}
                >
                  <MoreHorizontal size={13} aria-hidden />
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <CaptureCardContextMenu
        menu={menu}
        folders={folders}
        onClose={() => setMenu(null)}
        onOpen={() => {
          if (menu?.kind === 'folder') {
            setActiveView({ kind: 'folder', folderId: menu.folderId })
          }
        }}
        onRenameFolder={openRenameFolderDialog}
        onMergeFolderInto={openMergeFoldersDialog}
        onDissolve={dissolveFolder}
        onDelete={() => {
          if (menu?.kind === 'folder') {
            confirmDeleteFolder(menu.folderId)
          }
        }}
      />
    </nav>
  )
}
