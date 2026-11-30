import type { KeywordEntry } from '@sherpaw/kws'

import { DEFAULT_VOICE_WAKE_WORD } from '../../preferences/voiceAssistant'

/**
 * Fixed open-vocabulary keyword entry for sherpa-onnx GigaSpeech BPE tokens.
 *
 * Tokens come from SentencePiece on the upstream `bpe.model` for the phrase
 * "HEY PURE" (uppercase, matching sherpa's English KWS convention):
 *   ▁HE Y ▁P URE
 *
 * Score/threshold follow sherpa KWS defaults used in upstream examples
 * (boost 1.5, trigger threshold 0.25).
 */
export const HEY_PURE_KWS_LABEL = DEFAULT_VOICE_WAKE_WORD

export const HEY_PURE_KWS_KEYWORDS: readonly KeywordEntry[] = [
  {
    label: HEY_PURE_KWS_LABEL,
    score: 1.5,
    threshold: 0.25,
    matches: [
      {
        tokens: ['▁HE', 'Y', '▁P', 'URE'],
        score: 1.5,
        threshold: 0.25,
      },
    ],
  },
]

/** Public URL path where Vite stages the vendored preload pack. */
export const KWS_MODEL_PUBLIC_BASE = '/models/kws'
