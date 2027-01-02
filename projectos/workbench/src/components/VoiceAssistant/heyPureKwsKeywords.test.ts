import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { DEFAULT_VOICE_WAKE_WORD } from '../../preferences/voiceAssistant'
import { HEY_PURE_KWS_KEYWORDS, HEY_PURE_KWS_LABEL } from './heyPureKwsKeywords'

/** Must match `vite/offlineKwsAssets.ts` `KWS_MODEL_DIR_NAME` / vendor tree. */
const KWS_MODEL_DIR_NAME = 'sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01'

const workbenchRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const vendorTokensPath = join(
  workbenchRoot,
  'vendor',
  'kws',
  KWS_MODEL_DIR_NAME,
  'tokens.txt',
)
const publicTokensPath = join(
  workbenchRoot,
  'public',
  'models',
  'kws',
  'tokens.txt',
)

function parseTokenVocab(tokensText: string): Set<string> {
  const vocab = new Set<string>()
  for (const line of tokensText.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    // sherpa tokens.txt lines are "<symbol> <id>"
    const symbol = trimmed.split(/\s+/)[0]
    if (symbol) vocab.add(symbol)
  }
  return vocab
}

describe('heyPureKwsKeywords', () => {
  it('targets the fixed product wake phrase with GigaSpeech BPE tokens', () => {
    expect(HEY_PURE_KWS_LABEL).toBe(DEFAULT_VOICE_WAKE_WORD)
    expect(HEY_PURE_KWS_KEYWORDS).toHaveLength(1)
    expect(HEY_PURE_KWS_KEYWORDS[0]?.matches).toHaveLength(1)
    expect(HEY_PURE_KWS_KEYWORDS[0]?.matches[0]?.tokens).toEqual([
      '▁HE',
      'Y',
      '▁P',
      'URE',
    ])
  })

  it('uses the same score and threshold across all match entries', () => {
    const entry = HEY_PURE_KWS_KEYWORDS[0]!
    for (const m of entry.matches) {
      expect(m.score).toBe(entry.score)
      expect(m.threshold).toBe(entry.threshold)
    }
  })

  it('only registers keyword tokens that exist in the vendored GigaSpeech tokens.txt', () => {
    const vocab = parseTokenVocab(readFileSync(vendorTokensPath, 'utf8'))
    expect(vocab.size).toBeGreaterThan(0)

    const used: string[] = []
    for (const entry of HEY_PURE_KWS_KEYWORDS) {
      for (const match of entry.matches) {
        used.push(...match.tokens)
      }
    }
    expect(used.length).toBeGreaterThan(0)

    const missing = [...new Set(used)].filter((token) => !vocab.has(token))
    expect(missing).toEqual([])
  })

  it('keeps public/models/kws tokens in sync with the vendor vocab when staged', () => {
    let publicText: string
    try {
      publicText = readFileSync(publicTokensPath, 'utf8')
    } catch {
      // Staging happens at Vite configResolved; may be absent in a bare checkout.
      return
    }
    const vendor = parseTokenVocab(readFileSync(vendorTokensPath, 'utf8'))
    const staged = parseTokenVocab(publicText)
    expect(staged).toEqual(vendor)
  })
})
