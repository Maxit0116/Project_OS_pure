export function invokeMainPrompt(): void {
  window.dispatchEvent(new Event('projectos:main-prompt-invoke'))
}
