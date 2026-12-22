import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage, ChatThread } from '../../notifications/collaborationChatTypes'
import { installTestCollaborationDirectory } from '../../notifications/testDirectoryFixture'
import ChatTranscript from './ChatTranscript'

const NOW = Date.now()
const thread: ChatThread = {
  id: 'channel:ch_web_general',
  kind: 'channel',
  title: '#general',
  memberIds: ['person_me', 'person_alice'],
  unread: 0,
  updatedAt: NOW,
}

function message(id: string, authorId: string, offset: number, body = id): ChatMessage {
  return { id, threadId: thread.id, authorId, body, createdAt: NOW - offset, kind: 'text' }
}

function render(
  messages: ChatMessage[],
  unreadFromId?: string,
  extra: Partial<React.ComponentProps<typeof ChatTranscript>> = {},
) {
  return renderToStaticMarkup(
    <ChatTranscript
      thread={thread}
      messages={messages}
      tasks={[]}
      unreadMarker={unreadFromId ? { messageId: unreadFromId, count: 1 } : undefined}
      {...extra}
      onAdvanceTask={vi.fn()}
      onReply={vi.fn()}
      onToggleReaction={vi.fn()}
      onPin={vi.fn()}
      onMakeTask={vi.fn()}
      onRetry={vi.fn()}
      onOpenGraph={vi.fn()}
    />,
  )
}

describe('ChatTranscript', () => {
  beforeEach(() => {
    // Wave 4C emptied MOCK_PEOPLE; hydrate the shared test roster for identity/mentions.
    installTestCollaborationDirectory()
  })

  it('shows GitHub avatar, @login link and role badge on the first message of a run', () => {
    const html = render([message('a1', 'person_alice', 5000), message('a2', 'person_alice', 4000)])
    expect(html).toContain('https://github.com/alice.png')
    expect(html).toContain('href="https://github.com/alice"')
    expect(html).toContain('@alice')
    // name line renders once for the grouped run
    expect(html.match(/href="https:\/\/github.com\/alice"/g)?.length).toBe(1)
    expect(html).toContain('role="log"')
  })

  it('does not render a name line or avatar for own messages', () => {
    const html = render([message('m1', 'person_me', 1000)])
    expect(html).not.toContain('github.com/you')
    expect(html).not.toContain('@you')
  })

  it('renders the unread divider and an empty state', () => {
    expect(render([message('a1', 'person_alice', 2000)], 'a1')).toContain('data-unread-divider')
    expect(render([])).toMatch(/class="[^"]*empty[^"]*"/)
  })

  it('renders markdown, code blocks, mentions and GitHub entity chips', () => {
    const html = render([
      message('r1', 'person_alice', 1000, 'ping @bob about #12 and `npm test`\n```ts\nconst x = 1\n```'),
    ], undefined, { thread: { ...thread, repoKey: 'acme/app-web' } })
    expect(html).toContain('href="https://github.com/bob"')
    expect(html).toContain('href="https://github.com/acme/app-web/issues/12"')
    expect(html).toMatch(/<code[^>]*>npm test<\/code>/)
    expect(html).toContain('const x = 1')
  })

  it('shows reply quotes, reactions, pinned mark and failed state', () => {
    const base = message('q1', 'person_bob', 5000, 'original text')
    const reply: ChatMessage = {
      ...message('q2', 'person_me', 4000, 'my answer'),
      replyToId: 'q1',
      status: 'failed',
      reactions: { '👍': ['person_bob', 'person_me'] },
    }
    const html = render([base, reply], undefined, { thread: { ...thread, pinnedMessageId: 'q1' } })
    expect(html).toContain('original text')
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('👍')
    expect(html).toMatch(/retry|重试/)
    expect(html).toMatch(/lucide-pin/)
  })

  it('renders GitHub event cards and the typing indicator', () => {
    const event: ChatMessage = {
      id: 'g1',
      threadId: thread.id,
      authorId: 'github',
      body: 'CI failed',
      createdAt: NOW - 1000,
      kind: 'github_event',
      githubEvent: { type: 'ci_failed', repo: 'acme/app-web', number: 128, title: 'fix: cookie', actor: 'alice' },
    }
    const html = render([event], undefined, { typingIds: ['agent_fe_specialist'] })
    expect(html).toContain('href="https://github.com/acme/app-web/pull/128"')
    expect(html).toContain('fix: cookie')
    expect(html).toContain('role="status"')
  })
})
