import { useEffect, useRef } from 'react'
import { getActiveLabSession } from '../../../../services/product-lab/index'
import { isDesktopApp } from '../../data/clientMode'
import { useProductLabStore } from '../../state/productLabStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import {
  applyLabAutoExpandIfPending,
  isLabDesktopRailLive,
  noteLabDesktopRailActivity,
  noteStencilCollapsed,
  noteStencilExpanded,
  queueLabAutoExpand,
  requestLabHoverCollapse,
  requestLabHoverOpen,
  resetLabDesktopPanelSession,
  setLabDesktopIdleHold,
  setLabDesktopPinned,
} from './labDesktopPanelController'
import type { LabDesktopCommand, LabDesktopSnapshot } from './labDesktopSync'

/**
 * Workbench-side bridge: publishes Lab snapshot to the Overlay rail and applies
 * Overlay commands into productLabStore (single data source).
 */
export default function LabDesktopBridgeHost() {
  const revisionRef = useRef(0)
  const railPresentedRef = useRef<boolean | null>(null)
  const document = useProductLabStore((s) => s.document)
  const noteDraft = useProductLabStore((s) => s.noteDraft)
  const draftDebugListIds = useProductLabStore((s) => s.draftDebugListIds)
  const desktopPanel = useProductLabStore((s) => s.desktopPanel)
  const lastJumpDetail = useProductLabStore((s) => s.lastJumpDetail)
  const projectId = useWorkbenchStore((s) => s.project?.projectId ?? null)

  useEffect(() => {
    if (!isDesktopApp()) return
    const bridge = window.projectOS?.labDesktop
    if (!bridge) return

    const session = getActiveLabSession(document)
    const sessionActive = Boolean(session && session.status !== 'ended')
    const railLive = isLabDesktopRailLive(sessionActive, desktopPanel)
    revisionRef.current += 1
    const snapshot: LabDesktopSnapshot = {
      projectId,
      document,
      noteDraft,
      draftDebugListIds: [...draftDebugListIds],
      panel: { ...desktopPanel },
      sessionActive,
      revision: revisionRef.current,
      lastJumpDetail,
    }
    bridge.publishSnapshot(snapshot)

    // presentRail() re-shows the overlay window. Calling it on every Lab
    // snapshot re-composited the always-on-top rail and made the workbench
    // flicker after a workspace opened. Occupancy follows armed + session,
    // not Lab session lifetime alone.
    if (railPresentedRef.current !== railLive) {
      railPresentedRef.current = railLive
      if (railLive) {
        void bridge.presentRail()
      } else {
        void bridge.hideRail()
      }
    }
  }, [
    document,
    noteDraft,
    draftDebugListIds,
    desktopPanel,
    lastJumpDetail,
    projectId,
  ])

  useEffect(() => {
    if (!isDesktopApp()) return
    const spatial = window.projectOS?.spatialPin
    if (!spatial?.onLocation) return
    const disposable = spatial.onLocation((payload) => {
      if (!payload || typeof payload !== 'object') return
      const record = payload as {
        appName?: unknown
        bundleId?: unknown
      }
      useProductLabStore.getState().rememberDevHost({
        appName: typeof record.appName === 'string' ? record.appName : null,
        bundleId: typeof record.bundleId === 'string' ? record.bundleId : null,
      })
    })
    return () => disposable.dispose()
  }, [])

  useEffect(() => {
    if (!isDesktopApp()) return
    const bridge = window.projectOS?.labDesktop
    if (!bridge?.onCommand) return

    const disposable = bridge.onCommand((raw) => {
      const command = raw as LabDesktopCommand
      const store = useProductLabStore.getState()
      switch (command.type) {
        case 'setNoteDraft':
          store.setNoteDraft(command.value)
          store.setDesktopPanel((panel) => noteLabDesktopRailActivity(panel))
          break
        case 'recordManualFinding':
          store.setDesktopPanel((panel) => noteLabDesktopRailActivity(panel))
          void store.recordManualFinding()
          break
        case 'toggleAcceptanceItem':
          store.setDesktopPanel((panel) => noteLabDesktopRailActivity(panel))
          void store.toggleAcceptanceItem(command.itemId, command.done)
          break
        case 'addAcceptanceItem':
          store.setDesktopPanel((panel) => noteLabDesktopRailActivity(panel))
          void store.addAcceptanceItem(command.text)
          break
        case 'updateAcceptanceItemText':
          store.setDesktopPanel((panel) => noteLabDesktopRailActivity(panel))
          void store.updateAcceptanceItemText(command.itemId, command.text)
          break
        case 'removeAcceptanceItem':
          store.setDesktopPanel((panel) => noteLabDesktopRailActivity(panel))
          void store.removeAcceptanceItem(command.itemId)
          break
        case 'dismissFinding':
          store.setDesktopPanel((panel) => noteLabDesktopRailActivity(panel))
          void store.dismissFinding(command.findingId)
          break
        case 'setPanelPinned':
          store.setDesktopPanel((panel) =>
            setLabDesktopPinned(panel, command.pinned),
          )
          break
        case 'requestHoverOpen':
          store.setDesktopPanel((panel) => requestLabHoverOpen(panel))
          break
        case 'requestHoverCollapse':
          store.setDesktopPanel((panel) => requestLabHoverCollapse(panel))
          break
        case 'applyAutoExpand':
          store.setDesktopPanel((panel) => applyLabAutoExpandIfPending(panel))
          break
        case 'noteStencilExpanded':
          store.setDesktopPanel((panel) => noteStencilExpanded(panel))
          break
        case 'noteStencilCollapsed':
          store.setDesktopPanel((panel) => noteStencilCollapsed(panel))
          break
        case 'noteDesktopRailActivity':
          store.setDesktopPanel((panel) => noteLabDesktopRailActivity(panel))
          break
        case 'setDesktopRailIdleHold':
          store.setDesktopPanel((panel) =>
            setLabDesktopIdleHold(panel, command.hold),
          )
          break
        case 'dismissDesktopRail':
          store.dismissDesktopRail()
          break
        case 'presentRail':
          void bridge.presentRail()
          break
        case 'hideRail':
          void bridge.hideRail()
          break
        case 'jumpToDevSurface':
          void store.jumpToDevSurface()
          break
        default:
          break
      }
    })

    return () => disposable.dispose()
  }, [])

  useEffect(() => {
    return () => {
      if (!isDesktopApp()) return
      useProductLabStore.getState().setDesktopPanel(() => resetLabDesktopPanelSession())
      void window.projectOS?.labDesktop?.hideRail?.()
    }
  }, [])

  return null
}

/** Queue one-shot auto-expand after a successful jump (store helper uses this). */
export function queueDesktopAutoExpandAfterJump(): void {
  useProductLabStore.getState().setDesktopPanel((panel) =>
    applyLabAutoExpandIfPending(queueLabAutoExpand(panel)),
  )
}
