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
})
