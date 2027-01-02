/**
 * Phase-2 local-app computer-use intents for Pure Voice.
 * Opens/activates other installed apps (macOS desktop). Does not send messages,
 * make purchases, or connect OAuth/SaaS accounts.
 */

export interface VoiceLocalAppTarget {
  /** Display / activation name passed to the OS (e.g. Safari). */
  appName: string
  /** Optional macOS bundle id for more reliable open. */
  bundleId?: string
  /** English + Chinese phrase fragments used for matching (lowercased). */
  patterns: string[]
}

/** Curated, commonly installed apps — not an exhaustive machine inventory. */
export const VOICE_LOCAL_APP_CATALOG: readonly VoiceLocalAppTarget[] = [
  {
    appName: 'Safari',
    bundleId: 'com.apple.Safari',
    patterns: ['open safari', 'launch safari', '打开 safari', '打开浏览器 safari'],
  },
  {
    appName: 'Finder',
    bundleId: 'com.apple.finder',
    patterns: ['open finder', 'launch finder', '打开 finder', '打开访达'],
  },
  {
    appName: 'Calculator',
    bundleId: 'com.apple.calculator',
    patterns: ['open calculator', 'launch calculator', '打开计算器', '打开 calculator'],
  },
  {
    appName: 'Notes',
    bundleId: 'com.apple.Notes',
    patterns: ['open notes', 'launch notes', 'notes app', '打开备忘录', '打开 notes'],
  },
  {
    appName: 'Calendar',
    bundleId: 'com.apple.iCal',
    patterns: ['open calendar', 'launch calendar', 'calendar app', '打开日历', '打开 calendar'],
  },
  {
    appName: 'Mail',
    bundleId: 'com.apple.mail',
    patterns: ['open mail', 'launch mail', 'mail app', '打开邮件', '打开 mail'],
  },
  {
    appName: 'Music',
    bundleId: 'com.apple.Music',
    patterns: ['open music', 'launch music', 'apple music', '打开音乐', '打开 music'],
  },
  {
    appName: 'Photos',
    bundleId: 'com.apple.Photos',
    patterns: ['open photos', 'launch photos', 'photos app', '打开照片', '打开 photos'],
  },
  {
    appName: 'System Settings',
    bundleId: 'com.apple.systempreferences',
    patterns: [
      'open system settings',
      'open system preferences',
      '打开系统设置',
      '打开系统偏好设置',
    ],
  },
  {
    appName: 'Google Chrome',
    bundleId: 'com.google.Chrome',
    patterns: [
      'open chrome',
      'launch chrome',
      'open google chrome',
      'launch google chrome',
      '打开 chrome',
      '打开谷歌浏览器',
    ],
  },
  {
    appName: 'Visual Studio Code',
    bundleId: 'com.microsoft.VSCode',
    patterns: ['open vs code', 'open vscode', 'launch vscode', '打开 vscode'],
  },
  {
    appName: 'Slack',
    bundleId: 'com.tinyspeck.slackmacgap',
    patterns: ['open slack', 'launch slack', '打开 slack'],
  },
] as const

export interface VoiceLocalAppAction {
  id: 'open_local_app'
  appName: string
  bundleId?: string
  /** Stable i18n key under voiceAssistant.actions.* */
  labelKey: 'voiceAssistant.actions.openLocalApp'
  /** Human-readable label fragment for confirm prompts. */
  displayName: string
}

/**
 * Still refused after DeskDive. General GUI automation is wired via
 * voiceDesktopComputerUse + runDesktopComputerUse (not this open-app path).
 */
export const STUBBED_VOICE_CAPABILITIES_PHASE2 = [
  'send_external_messages',
  'purchases',
  'oauth_account_connect',
] as const

const OPEN_PREFIX =
  /^(?:please\s+)?(?:open|launch|start|switch\s+to|focus|activate|打开|启动|切换到)\s+(.+)$/iu

/** Intents we refuse outright — never queue a computer-use action. */
const DISALLOWED_LOCAL_INTENT =
  /\b(send|text|message|email|dm|tweet|post|buy|purchase|order|pay|checkout|subscribe|oauth|sign\s*in|log\s*in|connect\s+account|authorize)\b|发送|发消息|发邮件|购买|下单|支付|登录|授权|连接账号/i

const APP_NAME_SAFE = /^[\p{L}\p{N}][\p{L}\p{N} .+\-()]{0,62}$/u

export function sanitizeLocalAppName(raw: string): string | null {
  const trimmed = raw.trim().replace(/\s+/g, ' ')
  if (!trimmed || trimmed.length > 64) return null
  if (!APP_NAME_SAFE.test(trimmed)) return null
  // Strip trailing filler words from speech ("open Safari please").
  const cleaned = trimmed
    .replace(/\s+(please|thanks|thank you|app|application|应用程序|应用)$/iu, '')
    .trim()
  if (!cleaned || !APP_NAME_SAFE.test(cleaned)) return null
  return cleaned
}

export function isDisallowedLocalComputerUseIntent(utterance: string): boolean {
  return DISALLOWED_LOCAL_INTENT.test(utterance)
}

function normalizeUtterance(utterance: string): string {
  return utterance.toLowerCase().replace(/\s+/g, ' ').trim()
}

function matchCatalog(normalized: string): VoiceLocalAppTarget | null {
  let best: VoiceLocalAppTarget | null = null
  let bestLen = 0
  for (const target of VOICE_LOCAL_APP_CATALOG) {
    for (const pattern of target.patterns) {
      if (normalized.includes(pattern) && pattern.length > bestLen) {
        best = target
        bestLen = pattern.length
      }
    }
  }
  return best
}

/**
 * Match a local-app open/activate request.
 * Returns null when the utterance is unrelated or is a disallowed computer-use intent.
 */
export function matchVoiceLocalAppAction(utterance: string): VoiceLocalAppAction | null {
  const normalized = normalizeUtterance(utterance)
  if (!normalized) return null
  if (isDisallowedLocalComputerUseIntent(utterance)) return null

  const catalogHit = matchCatalog(normalized)
  if (catalogHit) {
    return {
      id: 'open_local_app',
      appName: catalogHit.appName,
      ...(catalogHit.bundleId ? { bundleId: catalogHit.bundleId } : {}),
      labelKey: 'voiceAssistant.actions.openLocalApp',
      displayName: catalogHit.appName,
    }
  }

  const prefixMatch = OPEN_PREFIX.exec(utterance.trim())
  if (!prefixMatch?.[1]) return null
  const candidate = sanitizeLocalAppName(prefixMatch[1])
  if (!candidate) return null

  // Avoid claiming DevTool-shaped leftovers as local apps when matcher order changes.
  const lower = candidate.toLowerCase()
  if (
    lower === 'settings' ||
    lower === '设置' ||
    lower === 'terminal' ||
    lower === '终端' ||
    lower === 'command palette' ||
    lower === '命令面板'
  ) {
    return null
  }

  return {
    id: 'open_local_app',
    appName: candidate,
    labelKey: 'voiceAssistant.actions.openLocalApp',
    displayName: candidate,
  }
}
