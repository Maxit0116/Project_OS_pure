import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LabStateDocument, ProjectOSApi } from '@contracts/index'
import {
  createEmptyLabDocument,
  startLabSession,
  patchLabSession,
} from '../../../services/product-lab/index'
import { useProductLabStore } from './productLabStore'
import { useWorkbenchStore } from './workbenchStore'

describe('productLabStore acceptance checklist CRUD', () => {
  beforeEach(() => {
    useProductLabStore.getState().clear()
    useWorkbenchStore.setState({
      project: {
        projectId: 'proj_lab_acc',
        name: 'Lab Acc',
        rootPath: '/tmp/lab-acc',
        workspaceRoot: '/tmp/lab-acc',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      } as never,
      client: {
        upsertLabState: vi.fn(async (_projectId: string, document: LabStateDocument) => document),
        getLabState: vi.fn(async () => createEmptyLabDocument()),
      } as unknown as ProjectOSApi,
    })

    const started = startLabSession(createEmptyLabDocument(), {
      projectId: 'proj_lab_acc',
    })
    const document = patchLabSession(started.document, started.session.id, {
      status: 'experiencing',
      cardPhase: 'experiencing',
    })
    useProductLabStore.setState({
      document,
      noteDraft: '',
      draftDebugListIds: [],
      findingsOpen: true,
      busy: false,
      error: null,
    })
  })

  it('adds ordinary editable items without required acceptance flags', async () => {
    await useProductLabStore.getState().addAcceptanceItem('Ship checkout')
    const session = useProductLabStore.getState().activeSession()
    expect(session?.acceptanceChecklist).toEqual([
      expect.objectContaining({
        text: 'Ship checkout',
        required: false,
        done: false,
      }),
    ])
  })

  it('edits and deletes checklist items', async () => {
    await useProductLabStore.getState().addAcceptanceItem('Draft')
    const id = useProductLabStore.getState().activeSession()?.acceptanceChecklist?.[0]
      ?.id
    expect(id).toBeTruthy()

    await useProductLabStore
      .getState()
      .updateAcceptanceItemText(id!, 'Filled in')
    expect(
      useProductLabStore.getState().activeSession()?.acceptanceChecklist?.[0]?.text,
    ).toBe('Filled in')

    await useProductLabStore.getState().removeAcceptanceItem(id!)
    expect(
      useProductLabStore.getState().activeSession()?.acceptanceChecklist,
    ).toEqual([])
  })

  it('ignores empty text updates so schema stay valid', async () => {
    await useProductLabStore.getState().addAcceptanceItem('Keep me')
    const id = useProductLabStore.getState().activeSession()?.acceptanceChecklist?.[0]
      ?.id
    await useProductLabStore.getState().updateAcceptanceItemText(id!, '   ')
    expect(
      useProductLabStore.getState().activeSession()?.acceptanceChecklist?.[0]?.text,
    ).toBe('Keep me')
  })
})
