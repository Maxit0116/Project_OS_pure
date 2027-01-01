/**
 * Legacy Frontend UI Sandbox flag (`npm run dev:sandbox`) was removed in favor of
 * opening `sample-ui-workbench/` through normal Project OS Desktop.
 * Kept as a no-op so older tests / branches that mock it still resolve.
 */
export function isSandboxMode(): boolean {
  return false
}
