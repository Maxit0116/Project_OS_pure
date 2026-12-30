/**
 * Organize a finished voice utterance into a short confirm-before task card
 * using the in-app askAgent path. No new providers.
 */

export interface OrganizedVoiceCard {
  summary: string
  checklist: string[]
  sourceUtterance: string
  revision: number
}

export type OrganizeVoiceCardError = 'no_model' | 'failed' | 'empty'

export interface OrganizeVoiceCardResult {
  ok: true
  card: OrganizedVoiceCard
}

export interface OrganizeVoiceCardFailure {
  ok: false
  error: OrganizeVoiceCardError
}

const ORGANIZE_SYSTEM_INSTRUCTIONS = `Organize the user's spoken request into a short confirmation card.
Reply with ONLY valid JSON (no markdown fences, no commentary) in this shape:
{"summary":"one short sentence","checklist":["concrete work item", "..."]}
Rules:
- summary: clearer language for what they want overall
- checklist: 1–6 concrete requested work items (not a raw transcript dump)
- Prefer the user's language (English or Chinese)
- Do not invent work they did not ask for`

export function buildOrganizeCardPrompt(utterance: string): string {
  return `${ORGANIZE_SYSTEM_INSTRUCTIONS}

User request:
${utterance.trim()}`
}

function extractJsonObject(raw: string): unknown | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = (fence?.[1] ?? trimmed).trim()

  try {
    return JSON.parse(candidate) as unknown
  } catch {
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    try {
      return JSON.parse(candidate.slice(start, end + 1)) as unknown
    } catch {
      return null
    }
  }
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

/**
 * Parse a model reply into summary + checklist. Returns null when unusable.
 */
export function parseOrganizeCardResponse(
  raw: string,
  sourceUtterance: string,
  revision: number,
): OrganizedVoiceCard | null {
  const parsed = extractJsonObject(raw)
  if (!parsed || typeof parsed !== 'object') return null

  const record = parsed as Record<string, unknown>
  const summary = asNonEmptyString(record.summary)
  const listRaw = record.checklist

  if (!summary) return null
  if (!Array.isArray(listRaw)) return null

  const checklist = listRaw
    .map((item) => asNonEmptyString(item))
    .filter((item): item is string => Boolean(item))
    .slice(0, 8)

  if (checklist.length === 0) return null

  return {
    summary,
    checklist,
    sourceUtterance: sourceUtterance.trim(),
    revision,
  }
}

/** Format the confirmed card into one utterance for submitUtterance. */
export function formatOrganizeCardForSubmit(card: OrganizedVoiceCard): string {
  const items = card.checklist.map((item) => `- ${item}`).join('\n')
  return `${card.summary}\n${items}`.trim()
}

/**
 * Local fallback when no model is configured — never fake success.
 * Callers should prefer askAgent; this only documents the failure path for tests.
 */
export function organizeCardUnavailableReason(hasAskAgent: boolean): OrganizeVoiceCardError {
  return hasAskAgent ? 'failed' : 'no_model'
}
