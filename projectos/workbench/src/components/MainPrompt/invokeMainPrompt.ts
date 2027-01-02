export function invokeMainPrompt(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event('projectos:main-prompt-invoke'))
}
