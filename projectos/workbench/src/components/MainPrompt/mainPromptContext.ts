import type { PromptSurfaceId } from '@contracts/main-prompt'

export interface PromptContextPriorityInput {
  blockingModal: boolean
  lastSurfaceId: PromptSurfaceId | null
  lastSurfaceVisible: boolean
  overlaySurfaceId: PromptSurfaceId | null
  centerSurfaceId: PromptSurfaceId | null
  chatVisible: boolean
  welcome: boolean
  loading?: boolean
}

export function resolvePromptSurfaceId(
  input: PromptContextPriorityInput,
): PromptSurfaceId | null {
  if (input.blockingModal) return null
  if (input.lastSurfaceId && input.lastSurfaceVisible) return input.lastSurfaceId
  if (input.overlaySurfaceId) return input.overlaySurfaceId
  if (input.loading) return 'loading'
  if (input.welcome) return 'welcome'
  if (input.centerSurfaceId) return input.centerSurfaceId
  if (input.chatVisible) return 'chat'
  return 'chat'
}

export function isHiddenPromptSurfaceElement(element: Element): boolean {
  if (element.closest('[aria-hidden="true"]')) return true
  let current: Element | null = element
  while (current) {
    const style = current instanceof HTMLElement ? current.style : null
    if (style?.display === 'none') return true
    current = current.parentElement
  }
  const html = element as HTMLElement
  if (typeof html.getBoundingClientRect === 'function') {
    const rect = html.getBoundingClientRect()
    if (rect.width <= 0 && rect.height <= 0) return true
  }
  return false
}

export function surfaceIdFromElement(target: EventTarget | null): PromptSurfaceId | null {
  if (!(target instanceof Element)) return null
  const host = target.closest('[data-prompt-surface]')
  if (!host) return null
  if (isHiddenPromptSurfaceElement(host)) return null
  const id = host.getAttribute('data-prompt-surface')
  return id as PromptSurfaceId | null
}

const TEXT_ENTRY_SELECTOR = [
  'input',
  'textarea',
  'select',
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '.monaco-editor',
  '.xterm',
  '.xterm-helper-textarea',
  'webview',
  'iframe',
].join(',')

const CONTROL_SELECTOR = [
  'button',
  '[role="button"]',
  '[role="checkbox"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="treeitem"]',
  '[role="tab"]',
  '[role="switch"]',
  'a[href]',
  'summary',
].join(',')

export function isMainPromptTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target instanceof HTMLElement && target.isContentEditable) return true
  return Boolean(target.closest(TEXT_ENTRY_SELECTOR))
}

export function isMainPromptControlTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(target.closest(CONTROL_SELECTOR))
}

export function isLongPressSpaceEligible(options: {
  target: EventTarget | null
  composerOpen: boolean
  composing: boolean
}): boolean {
  if (options.composerOpen || options.composing) return false
  if (isMainPromptTextEntry(options.target)) return false
  if (isMainPromptControlTarget(options.target)) return false
  return true
}

export function isMainPromptComposerOpen(root: ParentNode = document): boolean {
  return Boolean(root.querySelector('[data-main-prompt]'))
}

export function hasBlockingModal(root: ParentNode = document): boolean {
  const nodes = root.querySelectorAll('[aria-modal="true"]')
  for (const node of nodes) {
    if (!(node instanceof Element)) continue
    if (node.closest('[data-main-prompt]')) continue
    if (node.closest('[data-settings-overlay]')) continue
    return true
  }
  return false
}

export function consumeMainPromptEscape(options: {
  composerOpen: boolean
  menuOpen: boolean
  voiceActive: boolean
}): 'menu' | 'voice' | 'close' | null {
  if (!options.composerOpen) return null
  if (options.menuOpen) return 'menu'
  if (options.voiceActive) return 'voice'
  return 'close'
}
