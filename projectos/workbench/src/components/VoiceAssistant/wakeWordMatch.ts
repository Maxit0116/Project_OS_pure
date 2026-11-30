/** Normalize spoken / configured wake phrases for comparison. */
export function normalizeWakePhrase(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\u4e00-\u9fff\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * True when `transcript` contains the configured wake word as a contiguous phrase.
 * Accepts trailing speech after the wake phrase (e.g. "hey pure open settings").
 */
export function matchesWakeWord(transcript: string, wakeWord: string): boolean {
  const hay = normalizeWakePhrase(transcript)
  const needle = normalizeWakePhrase(wakeWord)
  if (!hay || !needle) return false
  if (hay === needle) return true
  if (hay.startsWith(`${needle} `)) return true
  // Mid-stream continuous recognition may prepend noise; allow contained match
  // only when the wake phrase is multi-word (reduces false positives on "pure").
  if (needle.includes(' ') && hay.includes(needle)) return true
  return false
}

/** Strip the wake phrase from the start of a transcript when present. */
export function stripWakeWord(transcript: string, wakeWord: string): string {
  const hay = normalizeWakePhrase(transcript)
  const needle = normalizeWakePhrase(wakeWord)
  if (!needle) return transcript.trim()
  if (hay === needle) return ''
  if (hay.startsWith(`${needle} `)) {
    return hay.slice(needle.length).trim()
  }
  const idx = hay.indexOf(needle)
  if (needle.includes(' ') && idx >= 0) {
    return hay.slice(idx + needle.length).trim()
  }
  return transcript.trim()
}
