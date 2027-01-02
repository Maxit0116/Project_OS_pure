import type { PromptTargetId } from '@contracts/main-prompt'

const SUBMIT_TARGETS = new Set<PromptTargetId>([
  'chat',
  'function-map',
  'diagram',
  'reminder',
])

export function targetCanSubmit(target: PromptTargetId): boolean {
  return SUBMIT_TARGETS.has(target)
}

export function targetNeedsConfirm(
  currentTarget: PromptTargetId,
  nextTarget: PromptTargetId,
  navigateOnly: boolean,
): boolean {
  return navigateOnly || nextTarget !== currentTarget
}

export const PROMPT_TARGET_LABELS: Record<PromptTargetId, { en: string; zh: string }> = {
  chat: { en: 'Chat', zh: '对话' },
  'function-map': { en: 'Function Map', zh: '功能地图' },
  diagram: { en: 'Diagram Graph', zh: 'Diagram Graph' },
  wireframe: { en: 'Wireframe', zh: '线框' },
  reminder: { en: 'Reminder Graph', zh: 'Reminder Graph' },
  loops: { en: 'Loops', zh: 'Loops' },
  organization_v2: { en: 'Organization', zh: '组织' },
  'session-graph': { en: 'Sessions', zh: '会话' },
  github: { en: 'GitHub', zh: 'GitHub' },
  browser: { en: 'Browser', zh: '浏览器' },
  spatial: { en: 'Spatial Captures', zh: '空间截图' },
  marketplace: { en: 'Marketplace', zh: '市场' },
  code: { en: 'Code', zh: '代码' },
  terminal: { en: 'Terminal', zh: '终端' },
  settings: { en: 'Settings', zh: '设置' },
  welcome: { en: 'Welcome', zh: '欢迎页' },
}
