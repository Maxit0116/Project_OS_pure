const PALETTE_SIZE = 6

/**
 * Deterministic CSS variable for a given agent runId or label.
 * Colors are defined in `tokens.css` for both dark and light themes.
 */
export function agentColorVar(key: string): string {
  let hash = 0
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) | 0
  }
  const index = Math.abs(hash) % PALETTE_SIZE
  return `var(--live-agent-${index})`
}
