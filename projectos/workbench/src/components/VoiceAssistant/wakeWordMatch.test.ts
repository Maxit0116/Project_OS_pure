import { describe, expect, it } from 'vitest'

import { matchesWakeWord, normalizeWakePhrase, stripWakeWord } from './wakeWordMatch'

describe('wakeWordMatch', () => {
  it('matches the product default Hey Pure', () => {
    expect(matchesWakeWord('Hey Pure', 'Hey Pure')).toBe(true)
    expect(matchesWakeWord('hey pure, open settings', 'Hey Pure')).toBe(true)
    expect(matchesWakeWord('HEY  PURE!', 'Hey Pure')).toBe(true)
  })

  it('does not treat bare pure as a wake when wake word is multi-word', () => {
    expect(matchesWakeWord('pure', 'Hey Pure')).toBe(false)
    expect(matchesWakeWord('hey', 'Hey Pure')).toBe(false)
  })

  it('strips the wake phrase for residual commands', () => {
    expect(stripWakeWord('Hey Pure open settings', 'Hey Pure')).toBe('open settings')
    expect(stripWakeWord('Hey Pure', 'Hey Pure')).toBe('')
  })

  it('normalizes punctuation and case', () => {
    expect(normalizeWakePhrase('Hey, Pure!!!')).toBe('hey pure')
  })

  it('matches a custom saved wake word after Settings confirm', () => {
    expect(matchesWakeWord('okay pure open terminal', 'Okay Pure')).toBe(true)
    expect(stripWakeWord('okay pure open terminal', 'Okay Pure')).toBe('open terminal')
  })
})
