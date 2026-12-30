import { describe, expect, it } from 'vitest'
import {
  githubEntityHref,
  hasGithubEntities,
  parseInline,
  parseRichText,
} from './chatRichText'

describe('parseRichText', () => {
  it('splits fenced code blocks from paragraphs', () => {
    const blocks = parseRichText('see:\n```ts\nconst a = 1\n```\ndone')
    expect(blocks.map((block) => block.t)).toEqual(['para', 'code', 'para'])
    expect(blocks[1]).toEqual({ t: 'code', lang: 'ts', text: 'const a = 1' })
  })

  it('keeps plain text as one paragraph', () => {
    expect(parseRichText('hello\nworld')).toEqual([
      { t: 'para', children: [{ t: 'text', text: 'hello\nworld' }] },
    ])
    expect(parseRichText('')).toEqual([])
  })
})

describe('parseInline', () => {
  it('parses inline code, bold and italic', () => {
    expect(parseInline('use `npm i` **now** and *later*').map((n) => n.t)).toEqual([
      'text', 'code', 'text', 'bold', 'text', 'italic',
    ])
  })

  it('detects mentions, issues, repo issues and commit shas', () => {
    const nodes = parseInline('@alice fixed #12 and acme/api-core#7 in 3f2a9bc')
    expect(nodes.filter((n) => n.t !== 'text').map((n) => n.t)).toEqual([
      'mention', 'issue', 'issue', 'commit',
    ])
    const issue = nodes.find((n) => n.t === 'issue' && n.repo)
    expect(issue && issue.t === 'issue' && issue.number).toBe(7)
  })

  it('turns GitHub urls into entity chips and keeps other urls as links', () => {
    const nodes = parseInline(
      'https://github.com/acme/app-web/pull/45 https://github.com/acme/app-web/commit/3f2a9bc1 https://example.com/x.',
    )
    const kinds = nodes.filter((n) => n.t !== 'text').map((n) => n.t)
    expect(kinds).toEqual(['issue', 'commit', 'link'])
    const link = nodes.find((n) => n.t === 'link')
    expect(link && link.t === 'link' && link.href).toBe('https://example.com/x')
  })

  it('does not treat ordinary words, emails or channel names as entities', () => {
    const nodes = parseInline('deleted mail me@example.com in #general, 1234567 items')
    expect(nodes).toEqual([{ t: 'text', text: 'deleted mail me@example.com in #general, 1234567 items' }])
  })
})

describe('github entity helpers', () => {
  it('detects entities and builds hrefs with a fallback repo', () => {
    expect(hasGithubEntities('see #3')).toBe(true)
    expect(hasGithubEntities('nothing here')).toBe(false)
    const nodes = parseInline('#3 3f2a9bc')
    const [issue, , commit] = nodes
    expect(githubEntityHref(issue as never, 'acme/app-web')).toBe('https://github.com/acme/app-web/issues/3')
    expect(githubEntityHref(commit as never, 'acme/app-web')).toBe('https://github.com/acme/app-web/commit/3f2a9bc')
    expect(githubEntityHref(issue as never)).toBeUndefined()
  })
})
