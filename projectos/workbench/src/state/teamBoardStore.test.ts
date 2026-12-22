import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyTeamBoardDocument } from '@contracts/index'
import { useCollaborationChatStore } from './collaborationChatStore'
import { useTeamBoardStore } from './teamBoardStore'
import { useWorkbenchStore } from './workbenchStore'

describe('teamBoardStore', () => {
  beforeEach(() => {
    useTeamBoardStore.setState({
      document: emptyTeamBoardDocument('2026-12-18T10:00:00.000Z'),
      loadedProjectId: null,
      busy: false,
      digesting: false,
      error: null,
      selectedCardId: null,
      categoryFilter: 'all',
      timeRange: 'all',
      repoFilter: 'all',
      searchQuery: '',
      settingsOpen: false,
      pendingDrawerOpen: false,
    })
    const now = Date.now()
    useCollaborationChatStore.setState({
      mode: 'chat',
      lens: 'repo',
      threads: [
        {
          id: 'channel:ch_web_general',
          kind: 'channel',
          title: '#general',
          channelId: 'ch_web_general',
          repoKey: 'acme/app-web',
          memberIds: ['person_me', 'person_alice', 'person_bob'],
          unread: 0,
          updatedAt: now,
        },
      ],
      messages: [
        {
          id: 'seed_blocker',
          threadId: 'channel:ch_web_general',
          authorId: 'person_alice',
          body: 'Critical blocker: login handoff is blocked on the session cookie shape in production.',
          createdAt: now - 60_000,
          kind: 'text',
        },
      ],
      tasks: [],
      profiles: {},
      activeThreadId: null,
      unreadMarkers: {},
      typing: {},
    })
  })

  it('runs manual digest, edits candidate, respects hideExcerpts, publishes and archives card', async () => {
    const proposals = await useTeamBoardStore.getState().runDigestNow({
      source: 'manual',
      nowMs: Date.now() + 1_000,
    })
    expect(proposals.length).toBeGreaterThanOrEqual(1)

    const proposal = proposals[0]
    const candidate = proposal.candidates[0]

    // Proposal card is appended into the chat thread
    const chatMessages = useCollaborationChatStore.getState().messages
    expect(chatMessages.some((m) => m.proposalId === proposal.id)).toBe(true)

    await useTeamBoardStore.getState().updateCandidate(proposal.id, candidate.id, {
      title: 'Refined blocker title',
      category: 'architecture',
    })
    await useTeamBoardStore.getState().setProposalPrivacy(proposal.id, {
      hideExcerpts: true,
    })

    const published = await useTeamBoardStore.getState().approveProposal(proposal.id)
    expect(published).toBe(true)

    const cards = useTeamBoardStore.getState().document.cards
    expect(cards).toHaveLength(1)
    expect(cards[0].title).toBe('Refined blocker title')
    expect(cards[0].category).toBe('architecture')
    expect(cards[0].signals[0].excerpt).toBeUndefined()

    await useTeamBoardStore.getState().moveCard(cards[0].id, 'focus')
    expect(useTeamBoardStore.getState().document.cards[0].status).toBe('focus')

    // Comments & pin
    await useTeamBoardStore.getState().addComment(cards[0].id, 'What does this mean?', ['person_alice'])
    const cmt = useTeamBoardStore.getState().document.cards[0].comments[0]
    expect(cmt.body).toBe('What does this mean?')
    await useTeamBoardStore.getState().togglePinComment(cards[0].id, cmt.id)
    expect(useTeamBoardStore.getState().document.cards[0].comments[0].pinned).toBe(true)

    // AI Chat sidebar handoff in read-only ask mode
    const setRightPanelOpen = vi.fn()
    const setChatMode = vi.fn(async () => undefined)
    const sendPrompt = vi.fn(async () => undefined)
    useWorkbenchStore.setState({ setRightPanelOpen, setChatMode, sendPrompt })
    await useTeamBoardStore.getState().askAiAboutCard(cards[0].id, 'Explain impact')
    expect(setRightPanelOpen).toHaveBeenCalledWith(true)
    expect(setChatMode).toHaveBeenCalledWith('ask')
    expect(sendPrompt).toHaveBeenCalledWith(expect.stringContaining('Refined blocker title'))
    expect(sendPrompt).toHaveBeenCalledWith(expect.stringContaining('Explain impact'))

    await useTeamBoardStore.getState().archiveCard(cards[0].id)
    expect(useTeamBoardStore.getState().document.cards[0].archived).toBe(true)
  })
})
