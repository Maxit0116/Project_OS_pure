import { describe, expect, it } from 'vitest'

import { DEFAULT_VOICE_WAKE_WORD } from '../../preferences/voiceAssistant'
import { HEY_PURE_KWS_KEYWORDS, HEY_PURE_KWS_LABEL } from './heyPureKwsKeywords'

describe('heyPureKwsKeywords', () => {
  it('targets the fixed product wake phrase with GigaSpeech BPE tokens', () => {
    expect(HEY_PURE_KWS_LABEL).toBe(DEFAULT_VOICE_WAKE_WORD)
    expect(HEY_PURE_KWS_KEYWORDS).toHaveLength(1)
    expect(HEY_PURE_KWS_KEYWORDS[0]?.matches[0]?.tokens).toEqual([
      '▁HE',
      'Y',
      '▁P',
      'URE',
    ])
  })

  it('includes an alternative single-token HEY tokenisation for robustness', () => {
    const entry = HEY_PURE_KWS_KEYWORDS[0]
    expect(entry?.matches.length).toBeGreaterThanOrEqual(2)
    const hasAlt = entry?.matches.some(
      (m) => m.tokens[0] === '▁HEY' && m.tokens.includes('▁P'),
    )
    expect(hasAlt).toBe(true)
  })

  it('uses the same score and threshold across all match entries', () => {
    const entry = HEY_PURE_KWS_KEYWORDS[0]!
    for (const m of entry.matches) {
      expect(m.score).toBe(entry.score)
      expect(m.threshold).toBe(entry.threshold)
    }
  })
})
