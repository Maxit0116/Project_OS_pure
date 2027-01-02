export interface LaneMission {
  brief: string
  detail: string
  sourceTurns: string[]
  thinFollowUp: boolean
}

export interface LaneMissionInput {
  userPrompts?: readonly string[]
  fallbacks?: readonly (string | null | undefined)[]
  followUpLabel?: string
  emptyLabel?: string
  maxBriefChars?: number
}

const DEFAULT_MAX_BRIEF = 72
const PROMPT_WINDOW = 4

const THIN_FOLLOW_UP =
  /^(ok(ay)?|yes|yep|sure|lgtm|go ahead|do it|please do|continue|proceed|sounds good|approved?|ship it|implement( it| this| that)?|按(这个|此|已确认的?)?(方案|计划)?(来)?(实现|做|执行)|可以[，,.]?(开始|实现|做)?|开始(做|实现|吧)?|继续|确认|就这样|去做|实现吧)[\s!！。.?？]*$/iu

function collapse(text: string): string {
  return text.trim().replace(/\s+/g, ' ')
}

function firstSentence(text: string): string {
  const match = text.match(/^(.+?[.!?。！？])(?:\s|$)/u)
  return collapse(match?.[1] ?? text)
}

export function clipMission(text: string, maxChars = DEFAULT_MAX_BRIEF): string {
  const value = collapse(text)
  if (value.length <= maxChars) return value
  return `${value.slice(0, Math.max(1, maxChars - 1))}…`
}

function hasConcreteObject(text: string): boolean {
  return /[./\\][\w.-]+|\.\w{1,5}\b|[A-Za-z]{5,}|[\u3400-\u9fff]{4,}/u.test(text)
}

export function isThinFollowUp(text: string): boolean {
  const value = collapse(text)
  if (!value) return true
  if (THIN_FOLLOW_UP.test(value)) return true
  const stripped = value
    .replace(/^(plan looks good|looks good|sounds good|lgtm)[.!。！]?\s*/iu, '')
    .replace(/^(方案)?(可以|不错|没问题|通过)[，,。.!！]?\s*/u, '')
  if (stripped !== value && (THIN_FOLLOW_UP.test(stripped) || stripped.length <= 24)) {
    return true
  }
  if (
    value.length <= 42 &&
    /(implement|go ahead|按.+方案|开始实现|按这个)/iu.test(value) &&
    !hasConcreteObject(value.replace(/implement( it| this| that)?/iu, ''))
  ) {
    return true
  }
  if (value.length <= 18 && /^(按|照|就|可|好|行|嗯|继续|开始|确认)/u.test(value)) {
    return true
  }
  return value.length < 12 && !hasConcreteObject(value)
}

function substanceScore(text: string): number {
  const value = collapse(text)
  if (!value) return 0
  let score = Math.min(value.length, 80)
  if (/[./\\][\w.-]+|\.\w{1,5}\b/u.test(value)) score += 12
  if (/[\u3400-\u9fff]{6,}/u.test(value)) score += 8
  if (isThinFollowUp(value)) score -= 40
  return score
}

function usablePrompts(prompts: readonly string[] | undefined): string[] {
  if (!prompts?.length) return []
  return prompts.map(collapse).filter((text) => text.length > 0).slice(-PROMPT_WINDOW)
}

function firstFallback(fallbacks: readonly (string | null | undefined)[] | undefined): string {
  for (const item of fallbacks ?? []) {
    const value = item ? collapse(item) : ''
    if (value) return value
  }
  return ''
}

/**
 * Distill the user's current task from recent prompts.
 * Thin follow-ups such as "implement the plan" pull the earlier task description forward.
 */
export function projectLaneMission(input: LaneMissionInput): LaneMission {
  const maxBrief = input.maxBriefChars ?? DEFAULT_MAX_BRIEF
  const prompts = usablePrompts(input.userPrompts)
  const followUpLabel = collapse(input.followUpLabel ?? '')
  const emptyLabel = collapse(input.emptyLabel ?? '')

  if (prompts.length === 0) {
    const fallback = firstFallback(input.fallbacks) || emptyLabel
    return {
      brief: clipMission(fallback, maxBrief),
      detail: fallback,
      sourceTurns: fallback ? [fallback] : [],
      thinFollowUp: false,
    }
  }

  const latest = prompts[prompts.length - 1]!
  const thin = isThinFollowUp(latest)
  const prior = prompts.slice(0, -1)
  const substantive = [...prior].reverse().find((text) => substanceScore(text) >= 20) ?? prior.at(-1)

  let briefSource = latest
  let sourceTurns = [latest]
  if (thin && substantive) {
    const goal = firstSentence(substantive)
    const suffix = followUpLabel || (latest.length <= 28 ? latest : '')
    briefSource = suffix ? `${goal} · ${suffix}` : goal
    sourceTurns = [substantive, latest]
  } else if (!thin && substantive && substanceScore(latest) < substanceScore(substantive) + 8) {
    briefSource = firstSentence(latest)
    sourceTurns = [substantive, latest]
  } else {
    briefSource = firstSentence(latest)
  }

  const brief = clipMissionPreservingSuffix(briefSource, maxBrief)
  const detail = sourceTurns.join('\n')
  return { brief, detail, sourceTurns, thinFollowUp: thin }
}

function clipMissionPreservingSuffix(text: string, maxChars: number): string {
  const value = collapse(text)
  if (value.length <= maxChars) return value
  const sep = ' · '
  const index = value.lastIndexOf(sep)
  if (index <= 0) return clipMission(value, maxChars)
  const suffix = value.slice(index + sep.length)
  const budget = maxChars - suffix.length - sep.length
  if (budget < 12) return clipMission(value, maxChars)
  return `${clipMission(value.slice(0, index), budget)}${sep}${suffix}`
}
