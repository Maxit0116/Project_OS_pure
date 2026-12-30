import { describe, expect, it } from 'vitest'
import {
  commitMessageBody,
  diffLineKind,
  nextSelectableIndex,
  resolveParentChips,
  splitFilePath,
  sumFileStats,
} from './commitAccordionModel'

describe('resolveParentChips', () => {
  const rows = [
    { sha: 'a30000000000aaaa', subject: 'feat: auth' },
    { sha: 'b20000000000bbbb', subject: 'feat: billing' },
  ]

  it('marks parents inside the window as jump targets with their subject', () => {
    const chips = resolveParentChips(['a30000000000aaaa', 'b20000000000bbbb'], rows)
    expect(chips.map((c) => c.inWindow)).toEqual([true, true])
    expect(chips[0]?.subject).toBe('feat: auth')
    expect(chips[0]?.short).toBe('a300000')
  })

  it('keeps parents outside the window as inert chips', () => {
    const chips = resolveParentChips(['c10000000000cccc'], rows)
    expect(chips[0]).toEqual({
      sha: 'c10000000000cccc',
      short: 'c100000',
      inWindow: false,
    })
  })

  it('matches abbreviated parent shas', () => {
    const chips = resolveParentChips(['a300000'], rows)
    expect(chips[0]?.inWindow).toBe(true)
    expect(chips[0]?.sha).toBe('a30000000000aaaa')
  })
})

describe('sumFileStats', () => {
  it('sums additions and deletions and reports missing stats', () => {
    expect(sumFileStats(undefined)).toEqual({
      additions: 0,
      deletions: 0,
      hasStats: false,
    })
    expect(
      sumFileStats([{ additions: 3, deletions: 1 }, { additions: 2 }, {}]),
    ).toEqual({ additions: 5, deletions: 1, hasStats: true })
  })
})

describe('commitMessageBody', () => {
  it('returns text after the subject line', () => {
    expect(commitMessageBody('subject')).toBe('')
    expect(commitMessageBody('subject\n\nbody line\nmore')).toBe(
      'body line\nmore',
    )
    expect(commitMessageBody(undefined)).toBe('')
  })
})

describe('diffLineKind', () => {
  it('tints add / del / hunk / meta and leaves context alone', () => {
    expect(diffLineKind('+added')).toBe('add')
    expect(diffLineKind('-removed')).toBe('del')
    expect(diffLineKind('@@ -1,2 +1,3 @@')).toBe('hunk')
    expect(diffLineKind('+++ b/a.ts')).toBe('meta')
    expect(diffLineKind('--- a/a.ts')).toBe('meta')
    expect(diffLineKind('diff --git a/a b/a')).toBe('meta')
    expect(diffLineKind(' unchanged')).toBe('context')
  })
})

describe('splitFilePath', () => {
  it('separates directory and file name', () => {
    expect(splitFilePath('src/a/b.ts')).toEqual({ dir: 'src/a/', name: 'b.ts' })
    expect(splitFilePath('README.md')).toEqual({ dir: '', name: 'README.md' })
  })
})

describe('nextSelectableIndex', () => {
  const rows = [
    { selectable: true },
    { selectable: false },
    { selectable: true },
  ]
  it('skips unselectable rows and stops at the ends', () => {
    expect(nextSelectableIndex(rows, 0, 1)).toBe(2)
    expect(nextSelectableIndex(rows, 2, -1)).toBe(0)
    expect(nextSelectableIndex(rows, 2, 1)).toBeNull()
    expect(nextSelectableIndex(rows, 0, -1)).toBeNull()
  })
})
