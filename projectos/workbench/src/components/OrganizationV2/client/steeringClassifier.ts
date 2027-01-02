import type { SteeringClass } from '../state/types'

/**
 * Deterministic Wave 2 frontend classifier (mock stand-in for A2 SteeringRouter).
 * Golden phrases from docs/organization-v2/02 + 03.
 */
export function classifySteeringIntent(text: string): SteeringClass {
  const raw = text.trim()
  const lower = raw.toLowerCase()

  const conflict =
    /废弃当前|推翻进度|contradict|冲突|违反|forbid_override|hard\s*budget|硬顶|硬停/i.test(raw) ||
    /discard\s+current|break\s+the\s+charter/i.test(lower)
  if (conflict) return 'conflict_gate'

  const fork =
    /同时|另开|并行|分身|fork|parallel|sibling|顺便.*(给|开)|开一个.*分身/i.test(raw) ||
    /at\s+the\s+same\s+time|spin\s+up\s+another/i.test(lower)
  if (fork) return 'auto_fork'

  const append =
    /做完这个再|下一步|追加|然后|afterwards|next\s+step|after\s+this|queue/i.test(raw) ||
    /append/i.test(lower)
  if (append) return 'append'

  const live =
    /立刻|现在|先别|马上|热注入|改成|stop\s+now|right\s+now|immediately|don't|do\s+not|先别改/i.test(
      raw,
    ) || /live\s*steer|hot\s*inject/i.test(lower)
  if (live) return 'live_steer'

  // Ambiguous → conflict_gate (do not guess)
  if (raw.length < 4) return 'conflict_gate'
  return 'append'
}

export function looksLikeClonePrompt(text: string): boolean {
  return /clone|分身|派生|migrate|迁移|spawn|rule\s*diff|宪章|loop|规则/i.test(text)
}
