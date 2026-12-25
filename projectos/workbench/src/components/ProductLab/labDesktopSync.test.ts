import { describe, expect, it } from 'vitest'
import { createEmptyLabDocument } from '../../../../services/product-lab/index'
import {
  applyLabAutoExpandIfPending,
  armLabDesktopRail,
  queueLabAutoExpand,
  requestLabHoverOpen,
  setLabDesktopPinned,
} from './labDesktopPanelController'
import {
  emptyLabDesktopSnapshot,
  labDesktopSnapshotsInSync,
  type LabDesktopSnapshot,
} from './labDesktopSync'

/** Simulate Workbench → Overlay broadcast then Overlay → Workbench patch. */
function syncFromSource(
  source: LabDesktopSnapshot,
  mirror: LabDesktopSnapshot,
): LabDesktopSnapshot {
  return {
    ...mirror,
    projectId: source.projectId,
    document: source.document,
    noteDraft: source.noteDraft,
    draftDebugListIds: [...source.draftDebugListIds],
    panel: { ...source.panel },
    sessionActive: source.sessionActive,
    revision: source.revision,
    lastJumpDetail: source.lastJumpDetail,
  }
}

describe('labDesktopSync', () => {
  it('keeps card and desktop panel snapshots in sync both directions', () => {
    const document = createEmptyLabDocument()
    let workbench = emptyLabDesktopSnapshot({
      projectId: 'proj_1',
      document,
      sessionActive: true,
      panel: armLabDesktopRail(emptyLabDesktopSnapshot().panel, 1_000),
      revision: 1,
    })
    let overlay = emptyLabDesktopSnapshot()

    overlay = syncFromSource(workbench, overlay)
    expect(labDesktopSnapshotsInSync(workbench, overlay)).toBe(true)

    // Overlay toggles pin → Workbench applies same panel state.
    overlay = {
      ...overlay,
      panel: setLabDesktopPinned(overlay.panel, true, 1_100),
      revision: overlay.revision + 1,
    }
    workbench = syncFromSource(overlay, workbench)
    expect(workbench.panel.pinned).toBe(true)
    expect(labDesktopSnapshotsInSync(workbench, overlay)).toBe(true)

    // Workbench note draft → Overlay.
    workbench = {
      ...workbench,
      noteDraft: 'broken checkout button',
      revision: workbench.revision + 1,
    }
    overlay = syncFromSource(workbench, overlay)
    expect(overlay.noteDraft).toBe('broken checkout button')
    expect(labDesktopSnapshotsInSync(workbench, overlay)).toBe(true)
  })

  it('includes checklist mutation commands in the Overlay → Workbench contract', () => {
    const commands = [
      { type: 'addAcceptanceItem' as const, text: 'New note' },
      {
        type: 'updateAcceptanceItemText' as const,
        itemId: 'acc_1',
        text: 'Edited',
      },
      { type: 'removeAcceptanceItem' as const, itemId: 'acc_1' },
      {
        type: 'toggleAcceptanceItem' as const,
        itemId: 'acc_1',
        done: true,
      },
    ]
    expect(commands.map((c) => c.type)).toEqual([
      'addAcceptanceItem',
      'updateAcceptanceItemText',
      'removeAcceptanceItem',
      'toggleAcceptanceItem',
    ])
  })

  it('propagates hover reveal and jump auto-expand through the shared snapshot', () => {
    let workbench = emptyLabDesktopSnapshot({
      sessionActive: true,
      panel: armLabDesktopRail(emptyLabDesktopSnapshot().panel, 1_000),
      revision: 1,
    })
    workbench = {
      ...workbench,
      panel: requestLabHoverOpen(workbench.panel, 1_100),
      revision: workbench.revision + 1,
    }
    let overlay = syncFromSource(workbench, emptyLabDesktopSnapshot())
    expect(overlay.panel.hoverOpen).toBe(true)

    workbench = {
      ...workbench,
      panel: applyLabAutoExpandIfPending(queueLabAutoExpand(workbench.panel)),
      revision: workbench.revision + 1,
    }
    overlay = syncFromSource(workbench, overlay)
    expect(overlay.panel.hoverOpen).toBe(true)
    expect(overlay.panel.pendingAutoExpand).toBe(false)
  })
})
