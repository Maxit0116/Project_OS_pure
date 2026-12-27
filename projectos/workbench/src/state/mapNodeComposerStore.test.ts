import { afterEach, describe, expect, it, vi } from 'vitest'
import { emptyComposerDraft } from '@contracts/index'
import { useWorkbenchStore } from './workbenchStore'
import { useMapNodeComposerStore } from './mapNodeComposerStore'

afterEach(() => {
  useMapNodeComposerStore.setState({
    open: false,
    collapsed: false,
    nodeId: null,
    drafts: {},
    sending: false,
    previewFromIndex: 0,
  })
  useWorkbenchStore.setState({
    leftPanelOpen: true,
    rightPanelOpen: false,
    selectedNodeId: null,
    messages: [],
    composerDraft: emptyComposerDraft(),
  })
})

describe('mapNodeComposerStore', () => {
  it('opens on a node and keeps per-node drafts', () => {
    useMapNodeComposerStore.getState().openForNode('feat_login')
    useMapNodeComposerStore.getState().setDraft('feat_login', emptyComposerDraft('Add Google login'))
    useMapNodeComposerStore.getState().openForNode('feat_home')

    expect(useMapNodeComposerStore.getState()).toMatchObject({
      open: true,
      collapsed: false,
      nodeId: 'feat_home',
    })
    expect(useMapNodeComposerStore.getState().drafts.feat_login?.text).toBe('Add Google login')
  })

  it('restores each node draft after dismissing and reopening the composer', () => {
    const store = useMapNodeComposerStore.getState()
    store.openForNode('feat_login')
    store.setDraft('feat_login', emptyComposerDraft('登录草稿\n第二行'))
    store.close()

    expect(useMapNodeComposerStore.getState().open).toBe(false)
    store.openForNode('feat_home')
    expect(useMapNodeComposerStore.getState().drafts.feat_home).toBeUndefined()
    store.setDraft('feat_home', emptyComposerDraft('首页草稿'))
    store.close()

    store.openForNode('feat_login')
    expect(useMapNodeComposerStore.getState().drafts.feat_login?.text).toBe('登录草稿\n第二行')
    store.setDraft('feat_login', emptyComposerDraft())
    store.close()
    store.openForNode('feat_login')
    expect(useMapNodeComposerStore.getState().drafts.feat_login?.text).toBe('')
    expect(useMapNodeComposerStore.getState().drafts.feat_home?.text).toBe('首页草稿')
  })

  it.each(['close', 'switch'])('keeps the current view when sending finishes after %s', async (action) => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => { finish = resolve })
    const sendPrompt = vi.fn(async () => {
      await pending
      useWorkbenchStore.setState({ refineLoading: true })
    })
    useWorkbenchStore.setState({
      sendPrompt,
      selectNode: vi.fn(async () => undefined),
      messages: [],
      refineLoading: false,
    })
    const store = useMapNodeComposerStore.getState()
    store.openForNode('feat_login')
    store.setDraft('feat_login', emptyComposerDraft('发送内容'))
    const sending = store.send()
    await vi.waitFor(() => expect(sendPrompt).toHaveBeenCalled())

    if (action === 'close') store.close()
    else store.openForNode('feat_home')
    finish()
    await sending

    expect(useMapNodeComposerStore.getState()).toMatchObject({
      open: action === 'switch',
      nodeId: action === 'switch' ? 'feat_home' : null,
      sending: false,
    })
    expect(useMapNodeComposerStore.getState().drafts.feat_login?.text).toBe('')
    useWorkbenchStore.setState({ refineLoading: false })
  })

  it('sends through sendPrompt without opening AI Chat and collapses the left panel', async () => {
    const sendPrompt = vi.fn(async () => {
      useWorkbenchStore.setState({
        messages: [
          {
            id: 'm1',
            role: 'user',
            content: 'Add Google login',
            timestamp: '2026-12-26T00:00:00.000Z',
          },
        ],
        refineLoading: true,
      })
    })
    const selectNode = vi.fn(async () => undefined)
    useWorkbenchStore.setState({
      sendPrompt,
      selectNode,
      leftPanelOpen: true,
      rightPanelOpen: false,
      messages: [],
      composerDraft: emptyComposerDraft('keep chat draft'),
    })
    useMapNodeComposerStore.getState().openForNode('feat_login')
    useMapNodeComposerStore.getState().setDraft('feat_login', emptyComposerDraft('Add Google login'))

    await useMapNodeComposerStore.getState().send()

    expect(selectNode).toHaveBeenCalledWith('feat_login')
    expect(sendPrompt).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Add Google login' }),
      { revealChat: false, preserveComposerDraft: true },
    )
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)
    expect(useWorkbenchStore.getState().rightPanelOpen).toBe(false)
    expect(useWorkbenchStore.getState().composerDraft.text).toBe('keep chat draft')
    expect(useMapNodeComposerStore.getState()).toMatchObject({
      open: true,
      collapsed: true,
      nodeId: 'feat_login',
    })
  })
})
