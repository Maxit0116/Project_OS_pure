import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronRight,
  Folder,
  FolderGit2,
  FolderInput,
  FolderMinus,
  FolderOpen,
  FolderOutput,
  Pencil,
  Trash2,
} from 'lucide-react'
import type { SpatialCaptureFolder } from '@contracts/spatial-capture-session'
import { useI18n } from '../../i18n'
import styles from './CaptureCardContextMenu.module.css'

const VIEWPORT_MARGIN = 8

export type CaptureCardContextMenuState =
  | {
      kind: 'folder'
      folderId: string
      x: number
      y: number
    }
  | {
      kind: 'workspace'
      sessionId: string
      folderId?: string
      x: number
      y: number
    }

interface Props {
  menu: CaptureCardContextMenuState | null
  folders: SpatialCaptureFolder[]
  onClose: () => void
  onOpen: () => void
  onRenameFolder?: (folderId: string) => void
  onMergeFolderInto?: (sourceFolderId: string, targetFolderId: string) => void
  onDissolve?: (folderId: string) => void
  onMoveToFolder?: (sessionId: string, folderId: string) => void
  onMoveToUngrouped?: (sessionId: string) => void
  onDelete: () => void
}

export default function CaptureCardContextMenu({
  menu,
  folders,
  onClose,
  onOpen,
  onRenameFolder,
  onMergeFolderInto,
  onDissolve,
  onMoveToFolder,
  onMoveToUngrouped,
  onDelete,
}: Props) {
  const { ts } = useI18n()
  const menuRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null)
  const [expanded, setExpanded] = useState<'move' | 'merge' | null>(null)

  useEffect(() => {
    setExpanded(null)
  }, [menu])

  useLayoutEffect(() => {
    if (!menu) {
      setPosition(null)
      return
    }
    const el = menuRef.current
    if (!el) {
      setPosition({ x: menu.x, y: menu.y })
      return
    }
    const rect = el.getBoundingClientRect()
    let x = menu.x
    let y = menu.y
    if (x + rect.width > window.innerWidth - VIEWPORT_MARGIN) {
      x = Math.max(VIEWPORT_MARGIN, window.innerWidth - rect.width - VIEWPORT_MARGIN)
    }
    if (y + rect.height > window.innerHeight - VIEWPORT_MARGIN) {
      y = Math.max(VIEWPORT_MARGIN, window.innerHeight - rect.height - VIEWPORT_MARGIN)
    }
    setPosition({ x, y })
  }, [menu, expanded])

  useEffect(() => {
    if (!menu) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (menuRef.current?.contains(target)) return
      onClose()
    }

    document.addEventListener('keydown', handleKeyDown, true)
    document.addEventListener('mousedown', handleMouseDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true)
      document.removeEventListener('mousedown', handleMouseDown)
    }
  }, [menu, onClose])

  if (!menu) return null

  const left = position?.x ?? menu.x
  const top = position?.y ?? menu.y
  const isFolder = menu.kind === 'folder'

  const otherFolders = isFolder
    ? folders.filter((f) => f.id !== menu.folderId)
    : folders.filter((f) => f.id !== menu.folderId)

  return createPortal(
    <div
      ref={menuRef}
      className={styles.menu}
      role="menu"
      aria-label={ts('spatialCaptures.cardContextMenu')}
      style={{ left, top }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <button
        type="button"
        role="menuitem"
        className={styles.menuItem}
        onClick={() => {
          onOpen()
          onClose()
        }}
      >
        <FolderOpen className={styles.menuItemIcon} size={14} aria-hidden />
        <span className={styles.menuItemLabel}>
          {isFolder ? ts('spatialCaptures.openFolder') : ts('spatialCaptures.open')}
        </span>
      </button>

      {isFolder ? (
        <>
          {onRenameFolder ? (
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                onRenameFolder(menu.folderId)
                onClose()
              }}
            >
              <Pencil className={styles.menuItemIcon} size={14} aria-hidden />
              <span className={styles.menuItemLabel}>
                {ts('spatialCaptures.rename')}
              </span>
            </button>
          ) : null}

          {onMergeFolderInto ? (
            <>
              <button
                type="button"
                role="menuitem"
                aria-expanded={expanded === 'merge'}
                className={styles.menuItem}
                onClick={() =>
                  setExpanded((cur) => (cur === 'merge' ? null : 'merge'))
                }
              >
                <FolderGit2 className={styles.menuItemIcon} size={14} aria-hidden />
                <span className={styles.menuItemLabel}>
                  {ts('spatialCaptures.mergeIntoFolder')}
                </span>
                <ChevronRight
                  size={13}
                  aria-hidden
                  className={`${styles.chevron} ${expanded === 'merge' ? styles.chevronOpen : ''}`}
                />
              </button>
              {expanded === 'merge' ? (
                <div className={styles.subList}>
                  {otherFolders.length === 0 ? (
                    <div className={styles.subEmpty}>
                      {ts('spatialCaptures.noOtherFolders')}
                    </div>
                  ) : (
                    otherFolders.map((target) => (
                      <button
                        key={target.id}
                        type="button"
                        role="menuitem"
                        className={styles.subItem}
                        onClick={() => {
                          onMergeFolderInto(menu.folderId, target.id)
                          onClose()
                        }}
                      >
                        <Folder size={12} aria-hidden className={styles.menuItemIcon} />
                        <span className={styles.menuItemLabel}>{target.name}</span>
                      </button>
                    ))
                  )}
                </div>
              ) : null}
            </>
          ) : null}

          {onDissolve ? (
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                onDissolve(menu.folderId)
                onClose()
              }}
            >
              <FolderMinus className={styles.menuItemIcon} size={14} aria-hidden />
              <span className={styles.menuItemLabel}>
                {ts('spatialCaptures.dissolveFolder')}
              </span>
            </button>
          ) : null}
        </>
      ) : (
        <>
          {onMoveToFolder ? (
            <>
              <button
                type="button"
                role="menuitem"
                aria-expanded={expanded === 'move'}
                className={styles.menuItem}
                onClick={() =>
                  setExpanded((cur) => (cur === 'move' ? null : 'move'))
                }
              >
                <FolderInput className={styles.menuItemIcon} size={14} aria-hidden />
                <span className={styles.menuItemLabel}>
                  {ts('spatialCaptures.moveToFolder')}
                </span>
                <ChevronRight
                  size={13}
                  aria-hidden
                  className={`${styles.chevron} ${expanded === 'move' ? styles.chevronOpen : ''}`}
                />
              </button>
              {expanded === 'move' ? (
                <div className={styles.subList}>
                  {otherFolders.length === 0 ? (
                    <div className={styles.subEmpty}>
                      {ts('spatialCaptures.navFoldersEmpty')}
                    </div>
                  ) : (
                    otherFolders.map((target) => (
                      <button
                        key={target.id}
                        type="button"
                        role="menuitem"
                        className={styles.subItem}
                        onClick={() => {
                          onMoveToFolder(menu.sessionId, target.id)
                          onClose()
                        }}
                      >
                        <Folder size={12} aria-hidden className={styles.menuItemIcon} />
                        <span className={styles.menuItemLabel}>{target.name}</span>
                      </button>
                    ))
                  )}
                </div>
              ) : null}
            </>
          ) : null}

          {menu.folderId && onMoveToUngrouped ? (
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                onMoveToUngrouped(menu.sessionId)
                onClose()
              }}
            >
              <FolderOutput className={styles.menuItemIcon} size={14} aria-hidden />
              <span className={styles.menuItemLabel}>
                {ts('spatialCaptures.moveToUngrouped')}
              </span>
            </button>
          ) : null}
        </>
      )}

      <div className={styles.separator} role="separator" />

      <button
        type="button"
        role="menuitem"
        className={`${styles.menuItem} ${styles.menuItemDanger}`}
        onClick={() => {
          onDelete()
          onClose()
        }}
      >
        <Trash2 className={styles.menuItemIcon} size={14} aria-hidden />
        <span className={styles.menuItemLabel}>
          {isFolder
            ? ts('spatialCaptures.deleteFolderCascade')
            : ts('spatialCaptures.delete')}
        </span>
      </button>
    </div>,
    document.body,
  )
}
