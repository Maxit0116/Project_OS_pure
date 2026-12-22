import { describe, expect, it } from 'vitest'
import {
  memoHasThread,
  memoIdeaTitle,
  memoStatusAfterHandoff,
  memoStatusAfterThesis,
} from './reminderMemoIdea'

describe('memo lifecycle mapping', () => {
  it('go → specced; pivot keeps exploring; park/kill shelve the idea', () => {
    expect(memoStatusAfterThesis('go')).toBe('specced')
    expect(memoStatusAfterThesis('pivot')).toBe('exploring')
    expect(memoStatusAfterThesis('park')).toBe('raw')
    expect(memoStatusAfterThesis('kill')).toBe('raw')
  })

  it('only a Plan / Agent handoff starts building', () => {
    expect(memoStatusAfterHandoff('plan')).toBe('building')
    expect(memoStatusAfterHandoff('agent')).toBe('building')
    expect(memoStatusAfterHandoff('ask_chat')).toBeNull()
  })

  it('knows when a memo already has a chat thread', () => {
    expect(memoHasThread({})).toBe(false)
    expect(memoHasThread({ linkedChatSessionId: 'chat_1' })).toBe(true)
  })

  it('builds a short single-line chat title', () => {
    expect(memoIdeaTitle('  a\n\n b  ')).toBe('a b')
    const long = 'x'.repeat(100)
    expect(memoIdeaTitle(long)).toHaveLength(40)
    expect(memoIdeaTitle(long).endsWith('…')).toBe(true)
  })
})
