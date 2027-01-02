import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../../i18n'
import { useSpatialCaptureStore } from '../../state/spatialCaptureStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import CaptureFolderNameDialog, {
  type CaptureNamePromptState,
} from './CaptureFolderNameDialog'
import dialogStyles from './CaptureFolderNameDialog.module.css'
import styles from './CaptureFolderDnD.module.css'
import {
  useCaptureFolderDrag,
  type CaptureDragSource,
  type CaptureDragState,
  type CaptureDropTarget,
} from './useCaptureFolderDrag'

interface CaptureFolderDnDValue {
  drag: CaptureDragState | null
  onPointerDown: (
    event: ReactPointerEvent,
    payload: {
      sessionId?: string | null
      sessionIds?: string[]
      folderId?: string | null
      title: string
      source: CaptureDragSource
    },
  ) => void
  onPointerMove: (event: ReactPointerEvent) => void
  onPointerUp: (event: ReactPointerEvent) => void
  consumeClickSuppression: () => boolean
  isDropActive: (kind: CaptureDropTarget['kind'], id?: string) => boolean
  openNewFolderDialog: (sessionIds?: string[]) => void
  openRenameFolderDialog: (folderId: string) => void
  openMergeFoldersDialog: (sourceFolderId: string, targetFolderId: string) => void
  dissolveFolder: (folderId: string) => void
  confirmDeleteFolder: (folderId: string) => void
  confirmDeleteSessions: (sessionIds: string[]) => void
}

const CaptureFolderDnDContext = createContext<CaptureFolderDnDValue | null>(null)

export function useCaptureFolderDnD(): CaptureFolderDnDValue {
  const value = useContext(CaptureFolderDnDContext)
  if (!value) {
    return {
      drag: null,
      onPointerDown: () => undefined,
      onPointerMove: () => undefined,
      onPointerUp: () => undefined,
      consumeClickSuppression: () => false,
      isDropActive: () => false,
      openNewFolderDialog: () => undefined,
      openRenameFolderDialog: () => undefined,
      openMergeFoldersDialog: () => undefined,
      dissolveFolder: () => undefined,
      confirmDeleteFolder: () => undefined,
      confirmDeleteSessions: () => undefined,
    }
  }
  return value
}

type PendingAction =
  | {
      type: 'merge_misc'
      sessionId: string
      otherSessionId: string
      fromTitle: string
      otherTitle: string
    }
  | {
      type: 'new_folder'
      sessionIds: string[]
    }
  | {
      type: 'rename_folder'
      folderId: string
    }
  | {
      type: 'merge_folders'
      sourceFolderId: string
      targetFolderId: string
      sourceName: string
      targetName: string
    }

interface ConfirmState {
  title: string
  message: string
  confirmLabel: string
  tone?: 'danger' | 'primary'
  onConfirm: () => Promise<void>
}

function ConfirmDialog({
  state,
  onCancel,
}: {
  state: ConfirmState
  onCancel: () => void
}) {
  const { ts } = useI18n()
  const titleId = useId()

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className={dialogStyles.backdrop} role="presentation" onClick={onCancel}>
      <div
        className={dialogStyles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id={titleId} className={dialogStyles.title}>
          {state.title}
        </h3>
        <p className={dialogStyles.hint}>{state.message}</p>
        <div className={dialogStyles.actions}>
          <button type="button" className={dialogStyles.btn} onClick={onCancel}>
            {ts('common.cancel')}
          </button>
          <button
            type="button"
            className={`${dialogStyles.btn} ${state.tone === 'primary' ? dialogStyles.primary : dialogStyles.danger}`}
            autoFocus
            onClick={() => {
              void state.onConfirm().finally(onCancel)
            }}
          >
            {state.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

interface ProviderProps {
  children: ReactNode
}

export function CaptureFolderDnDProvider({ children }: ProviderProps) {
  const { ts } = useI18n()
  const heads = useSpatialCaptureStore((s) => s.heads)
  const folders = useSpatialCaptureStore((s) => s.folders)
  const placeSession = useSpatialCaptureStore((s) => s.placeSession)
  const createFolder = useSpatialCaptureStore((s) => s.createFolder)
  const createFolderWithSessions = useSpatialCaptureStore(
    (s) => s.createFolderWithSessions,
  )
  const moveSessionsToFolder = useSpatialCaptureStore(
    (s) => s.moveSessionsToFolder,
  )
  const moveSessionsToUngrouped = useSpatialCaptureStore(
    (s) => s.moveSessionsToUngrouped,
  )
  const deleteFolder = useSpatialCaptureStore((s) => s.deleteFolder)
  const deleteSessions = useSpatialCaptureStore((s) => s.deleteSessions)
  const renameFolder = useSpatialCaptureStore((s) => s.renameFolder)
  const mergeFolders = useSpatialCaptureStore((s) => s.mergeFolders)
  const pushToast = useWorkbenchStore((s) => s.pushToast)

  const [pending, setPending] = useState<PendingAction | null>(null)
  const [prompt, setPrompt] = useState<CaptureNamePromptState | null>(null)
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null)

  const reportError = useCallback(
    (message: string | undefined) => {
      pushToast({
        type: 'error',
        message: message ?? ts('spatialCaptures.loadError'),
      })
    },
    [pushToast, ts],
  )

  const resolveDropIntent = useCallback(
    (
      activeDrag: CaptureDragState | null,
      target: CaptureDropTarget | null,
    ): string | null => {
      if (!activeDrag || !target) return null

      if (activeDrag.source === 'folder' && activeDrag.folderId) {
        if (
          target.kind === 'folder' &&
          target.folderId &&
          target.folderId !== activeDrag.folderId
        ) {
          const dest = folders.find((f) => f.id === target.folderId)
          if (!dest) return null
          return ts('spatialCaptures.dragIntentMergeFolders').replace(
            '{name}',
            dest.name,
          )
        }
        return null
      }

      const ids = activeDrag.sessionIds
      if (ids.length === 0) return null

      if (target.kind === 'folder' && target.folderId) {
        const dest = folders.find((f) => f.id === target.folderId)
        if (!dest) return null
        const allAlreadyInDest = ids.every((id) =>
          dest.memberSessionIds.includes(id),
        )
        if (allAlreadyInDest) return null
        return ts('spatialCaptures.dragIntentMoveToFolder').replace(
          '{name}',
          dest.name,
        )
      }

      if (target.kind === 'ungrouped') {
        const anyGrouped = ids.some((id) =>
          heads.some((h) => h.id === id && Boolean(h.folderId)),
        )
        if (!anyGrouped) return null
        return ts('spatialCaptures.dragIntentMoveToUngrouped')
      }

      if (target.kind === 'session' && target.sessionId && ids.length === 1) {
        const fromId = ids[0]!
        if (target.sessionId === fromId) return null
        const from = heads.find((h) => h.id === fromId)
        const other = heads.find((h) => h.id === target.sessionId)
        if (!from || !other) return null
        if (from.folderId || other.folderId) return null
        return ts('spatialCaptures.dragIntentMergeCaptures').replace(
          '{name}',
          other.title?.trim() || ts('spatialCaptures.sessionUntitled'),
        )
      }

      return null
    },
    [folders, heads, ts],
  )

  const openNewFolderDialog = useCallback(
    (sessionIds: string[] = []) => {
      setPending({ type: 'new_folder', sessionIds })
      setPrompt({
        kind: 'new_folder',
        defaultName: '',
      })
    },
    [],
  )

  const openRenameFolderDialog = useCallback(
    (folderId: string) => {
      const folder = folders.find((f) => f.id === folderId)
      if (!folder) return
      setPending({ type: 'rename_folder', folderId })
      setPrompt({
        kind: 'rename_folder',
        defaultName: folder.name,
      })
    },
    [folders],
  )

  const openMergeFoldersDialog = useCallback(
    (sourceFolderId: string, targetFolderId: string) => {
      if (sourceFolderId === targetFolderId) return
      const source = folders.find((f) => f.id === sourceFolderId)
      const dest = folders.find((f) => f.id === targetFolderId)
      if (!source || !dest) return
      setPending({
        type: 'merge_folders',
        sourceFolderId: source.id,
        targetFolderId: dest.id,
        sourceName: source.name,
        targetName: dest.name,
      })
      setPrompt({
        kind: 'merge_folders',
        defaultName: dest.name,
        sourceName: source.name,
        targetName: dest.name,
      })
    },
    [folders],
  )

  const dissolveFolder = useCallback(
    (folderId: string) => {
      const folder = folders.find((f) => f.id === folderId)
      if (!folder) return
      const runDissolve = async () => {
        const result = await deleteFolder(folderId, { cascade: false })
        if (!result.ok) {
          reportError(result.error)
          return
        }
        pushToast({
          type: 'info',
          message: ts('spatialCaptures.dissolveFolderDone').replace(
            '{name}',
            folder.name,
          ),
        })
      }
      if (folder.memberSessionIds.length === 0) {
        void runDissolve()
        return
      }
      setConfirmState({
        title: ts('spatialCaptures.dissolveFolderConfirmTitle'),
        message: ts('spatialCaptures.dissolveFolderConfirm')
          .replace('{name}', folder.name)
          .replace('{count}', String(folder.memberSessionIds.length)),
        confirmLabel: ts('spatialCaptures.dissolveFolder'),
        tone: 'primary',
        onConfirm: runDissolve,
      })
    },
    [deleteFolder, folders, pushToast, reportError, ts],
  )

  const confirmDeleteFolder = useCallback(
    (folderId: string) => {
      const folder = folders.find((f) => f.id === folderId)
      if (!folder) return
      const count = folder.memberSessionIds.length
      setConfirmState({
        title: ts('spatialCaptures.deleteFolderConfirmTitle'),
        message:
          count === 0
            ? ts('spatialCaptures.deleteEmptyFolderConfirm').replace(
                '{name}',
                folder.name,
              )
            : ts('spatialCaptures.deleteFolderConfirm')
                .replace('{name}', folder.name)
                .replace('{count}', String(count)),
        confirmLabel: ts('spatialCaptures.delete'),
        onConfirm: async () => {
          const result = await deleteFolder(folderId, { cascade: true })
          if (!result.ok) {
            reportError(
              result.error?.includes('in progress')
                ? ts('spatialCaptures.deleteBlocked')
                : result.error,
            )
          }
        },
      })
    },
    [deleteFolder, folders, reportError, ts],
  )

  const confirmDeleteSessions = useCallback(
    (sessionIds: string[]) => {
      const unique = [...new Set(sessionIds)]
      if (unique.length === 0) return
      const isSingle = unique.length === 1
      const head = isSingle ? heads.find((h) => h.id === unique[0]) : undefined
      setConfirmState({
        title: isSingle
          ? ts('spatialCaptures.deleteSessionConfirmTitle')
          : ts('spatialCaptures.deleteBatchConfirmTitle'),
        message: isSingle
          ? ts('spatialCaptures.deleteSessionConfirm').replace(
              '{name}',
              head?.title?.trim() || ts('spatialCaptures.sessionUntitled'),
            )
          : ts('spatialCaptures.deleteBatchConfirm').replace(
              '{count}',
              String(unique.length),
            ),
        confirmLabel: ts('spatialCaptures.delete'),
        onConfirm: async () => {
          const result = await deleteSessions(unique)
          if (!result.ok) {
            reportError(
              result.error?.includes('in progress')
                ? ts('spatialCaptures.deleteBlocked')
                : result.error,
            )
          }
        },
      })
    },
    [deleteSessions, heads, reportError, ts],
  )

  const handleDrop = useCallback(
    (activeDrag: CaptureDragState, target: CaptureDropTarget) => {
      if (!resolveDropIntent(activeDrag, target)) return

      if (activeDrag.source === 'folder' && activeDrag.folderId) {
        if (target.kind === 'folder' && target.folderId) {
          openMergeFoldersDialog(activeDrag.folderId, target.folderId)
        }
        return
      }

      const ids = activeDrag.sessionIds
      if (ids.length === 0) return

      if (target.kind === 'folder' && target.folderId) {
        void moveSessionsToFolder(ids, target.folderId).then((result) => {
          if (!result.ok) reportError(result.error)
        })
        return
      }

      if (target.kind === 'ungrouped') {
        void moveSessionsToUngrouped(ids).then((result) => {
          if (!result.ok) reportError(result.error)
        })
        return
      }

      if (target.kind === 'session' && target.sessionId && ids.length === 1) {
        const from = heads.find((h) => h.id === ids[0])
        const other = heads.find((h) => h.id === target.sessionId)
        if (!from || !other) return
        const defaultName =
          from.title?.trim() ||
          other.title?.trim() ||
          ts('spatialCaptures.folderUntitled')
        setPending({
          type: 'merge_misc',
          sessionId: from.id,
          otherSessionId: other.id,
          fromTitle: from.title?.trim() || '',
          otherTitle: other.title?.trim() || '',
        })
        setPrompt({
          kind: 'merge_misc',
          defaultName,
          allowKeepTitles: true,
        })
      }
    },
    [
      heads,
      moveSessionsToFolder,
      moveSessionsToUngrouped,
      openMergeFoldersDialog,
      reportError,
      resolveDropIntent,
      ts,
    ],
  )

  const {
    drag,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    consumeClickSuppression,
  } = useCaptureFolderDrag({ onDrop: handleDrop })

  const confirmPrompt = useCallback(
    async (result: { name: string; keepTitles: boolean }) => {
      const action = pending
      setPrompt(null)
      setPending(null)
      if (!action) return

      if (action.type === 'merge_misc') {
        const placeResult = await placeSession(action.sessionId, {
          mode: 'merge_misc',
          otherSessionId: action.otherSessionId,
          folderName: result.name,
          title: result.keepTitles
            ? action.fromTitle || `${result.name}-2`
            : `${result.name}-2`,
          otherTitle: result.keepTitles
            ? action.otherTitle || `${result.name}-1`
            : `${result.name}-1`,
        })
        if (!placeResult.ok) reportError(placeResult.error)
        return
      }

      if (action.type === 'new_folder') {
        const res =
          action.sessionIds.length > 0
            ? await createFolderWithSessions(result.name, action.sessionIds)
            : await createFolder(result.name)
        if (!res.ok) reportError(res.error)
        return
      }

      if (action.type === 'rename_folder') {
        const res = await renameFolder(action.folderId, result.name)
        if (!res.ok) reportError(res.error)
        return
      }

      if (action.type === 'merge_folders') {
        const mergeResult = await mergeFolders(
          action.sourceFolderId,
          action.targetFolderId,
          { name: result.name },
        )
        if (!mergeResult.ok) reportError(mergeResult.error)
      }
    },
    [
      createFolder,
      createFolderWithSessions,
      mergeFolders,
      pending,
      placeSession,
      renameFolder,
      reportError,
    ],
  )

  const activeIntent = useMemo(
    () => resolveDropIntent(drag, drag?.target ?? null),
    [drag, resolveDropIntent],
  )

  const isDropActive = useCallback(
    (kind: CaptureDropTarget['kind'], id?: string) => {
      if (!drag?.target || drag.target.kind !== kind || !activeIntent) {
        return false
      }
      if (kind === 'folder') {
        return Boolean(id && drag.target.folderId === id)
      }
      if (kind === 'session') {
        return Boolean(id && drag.target.sessionId === id)
      }
      return true
    },
    [activeIntent, drag],
  )

  const value = useMemo<CaptureFolderDnDValue>(
    () => ({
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
      confirmDeleteSessions,
    }),
    [
      confirmDeleteFolder,
      confirmDeleteSessions,
      consumeClickSuppression,
      dissolveFolder,
      drag,
      isDropActive,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      openMergeFoldersDialog,
      openNewFolderDialog,
      openRenameFolderDialog,
    ],
  )

  return (
    <CaptureFolderDnDContext.Provider value={value}>
      {children}
      {drag
        ? createPortal(
            <div
              className={styles.ghost}
              style={{ left: drag.x + 12, top: drag.y + 12 }}
              aria-hidden
            >
              <div className={styles.ghostTitle}>
                <span>{drag.title}</span>
                {drag.source === 'session' && drag.sessionIds.length > 1 ? (
                  <span className={styles.ghostCount}>
                    {drag.sessionIds.length}
                  </span>
                ) : null}
              </div>
              {activeIntent ? (
                <div className={styles.ghostIntent}>{activeIntent}</div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
      {prompt ? (
        <CaptureFolderNameDialog
          prompt={prompt}
          onCancel={() => {
            setPrompt(null)
            setPending(null)
          }}
          onConfirm={(result) => {
            void confirmPrompt(result)
          }}
        />
      ) : null}
      {confirmState
        ? createPortal(
            <ConfirmDialog
              state={confirmState}
              onCancel={() => setConfirmState(null)}
            />,
            document.body,
          )
        : null}
    </CaptureFolderDnDContext.Provider>
  )
}
