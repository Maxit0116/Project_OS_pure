import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WireframePack } from '@contracts/index'
import { useWireframePackStore } from './wireframePackStore'
import { useWorkbenchStore } from './workbenchStore'

const now = '2026-12-29T00:00:00.000Z'

function packFixture(overrides?: Partial<WireframePack>): WireframePack {
  return {
    id: 'wfp_keep',
    title: 'Team board',
    prompt: '从 0 做团队协作看板，需要列表、详情、空态与错误态',
    featureId: null,
    fidelity: 'l1',
    status: 'draft',
    version: 0,
    scope: 'ui_only',
    nonGoals: [],
    flow: [],
    screens: [
      {
        id: 'scr_detail',
        title: '团队协作看板 · 详情',
        role: 'main',
        htmlRelPath: 'detail.html',
        html: '<html></html>',
        regions: [
          {
            id: 'reg_sum',
            label: '摘要',
            intentBrief: 'fields',
            fields: ['name'],
          },
        ],
        notes: '',
      },
      {
        id: 'scr_list',
        title: '团队协作看板 · 列表',
        role: 'main',
        htmlRelPath: 'list.html',
        html: '<html></html>',
        regions: [
          {
            id: 'reg_list',
            label: 'Item list',
            intentBrief: 'list',
            fields: ['title'],
            cta: 'Open',
          },
        ],
        notes: '',
      },
    ],
    createdAt: now,
    updatedAt: now,
    visualFamily: 'ui-wireframe',
    ...overrides,
  }
}

describe('wireframePackStore prompt authoring', () => {
  beforeEach(() => {
    useWireframePackStore.getState().clear()
    useWireframePackStore.setState({
      composerDraft: 'keep this draft',
      currentPack: packFixture(),
      currentScreenId: 'scr_detail',
    })
  })

  it('keeps the draft and does not persist when the prompt is unparseable', async () => {
    const generateWireframePack = vi.fn()
    useWorkbenchStore.setState({
      client: { generateWireframePack } as never,
      project: { projectId: 'proj' } as never,
    })
    useWireframePackStore.setState({ currentPack: null, currentScreenId: null })
    const result = await useWireframePackStore.getState().generate('overlay', {
      prompt: 'demo',
      preserveComposerDraft: true,
    })
    expect(result).toBeNull()
    expect(generateWireframePack).not.toHaveBeenCalled()
    expect(useWireframePackStore.getState().composerDraft).toBe('keep this draft')
    expect(useWireframePackStore.getState().lastGenerateResult?.kind).toBe('clarify')
    expect(useWireframePackStore.getState().error).toMatch(/屏幕|screens/i)
  })

  it('offers an in-place update and keeps the pack id until accept', async () => {
    const updateWireframePackDraft = vi.fn(async (_projectId, packId, input) => ({
      ...packFixture(),
      id: packId,
      screens: input.screens,
      flow: input.flow ?? [],
      prompt: input.prompt ?? packFixture().prompt,
    }))
    const listWireframePacks = vi.fn(async () => [])
    const listWireframeGaps = vi.fn(async () => [])
    useWorkbenchStore.setState({
      client: {
        updateWireframePackDraft,
        listWireframePacks,
        listWireframeGaps,
      } as never,
      project: { projectId: 'proj' } as never,
    })

    const beforeId = useWireframePackStore.getState().currentPack?.id
    const offered = await useWireframePackStore.getState().generate('overlay', {
      prompt: '详情页加上负责人字段',
      preserveComposerDraft: true,
    })
    expect(offered?.id).toBe(beforeId)
    expect(updateWireframePackDraft).not.toHaveBeenCalled()
    expect(useWireframePackStore.getState().pendingPackUpdate?.packId).toBe('wfp_keep')
    expect(useWireframePackStore.getState().currentPack?.id).toBe('wfp_keep')

    useWireframePackStore.getState().dismissPackUpdate()
    expect(useWireframePackStore.getState().pendingPackUpdate).toBeNull()
    expect(useWireframePackStore.getState().currentPack?.id).toBe('wfp_keep')
    expect(
      useWireframePackStore
        .getState()
        .currentPack?.screens.find((screen) => screen.id === 'scr_detail')
        ?.regions[0]?.fields.includes('负责人'),
    ).toBe(false)

    await useWireframePackStore.getState().generate('overlay', {
      prompt: '详情页加上负责人字段',
      preserveComposerDraft: true,
    })
    const accepted = await useWireframePackStore.getState().acceptPackUpdate()
    expect(updateWireframePackDraft).toHaveBeenCalledTimes(1)
    expect(accepted?.id).toBe('wfp_keep')
    expect(useWireframePackStore.getState().currentPack?.id).toBe('wfp_keep')
    expect(useWireframePackStore.getState().composerDraft).toBe('keep this draft')
  })
})
