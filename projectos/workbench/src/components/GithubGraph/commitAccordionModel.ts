/**
 * Pure helpers for the History commit accordion (inline expansion under the
 * selected row): parent-chip resolution, file stats, diff tinting, key nav.
 */

export type CommitParentChip = {
  sha: string
  short: string
  /** Subject of the parent when it is inside the loaded History window. */
  subject?: string
  /** True when the parent row exists in the current window (jump target). */
  inWindow: boolean
}

/**
 * Resolve each parent sha against the loaded rows so the drawer can render
 * clickable chips that jump to the parent node (and dim ones outside the window).
 */
export function resolveParentChips(
  parentShas: readonly string[],
  rows: readonly { sha?: string; subject: string }[],
): CommitParentChip[] {
  return parentShas.map((parent) => {
    const hit = rows.find(
      (row) =>
        row.sha !== undefined &&
        (row.sha === parent ||
          row.sha.startsWith(parent) ||
          parent.startsWith(row.sha)),
    )
    return {
      sha: hit?.sha ?? parent,
      short: parent.slice(0, 7),
      ...(hit ? { subject: hit.subject } : {}),
      inWindow: Boolean(hit),
    }
  })
}

export function sumFileStats(
  files: readonly { additions?: number; deletions?: number }[] | undefined,
): { additions: number; deletions: number; hasStats: boolean } {
  let additions = 0
  let deletions = 0
  let hasStats = false
  for (const file of files ?? []) {
    if (typeof file.additions === 'number') {
      additions += file.additions
      hasStats = true
    }
    if (typeof file.deletions === 'number') {
      deletions += file.deletions
      hasStats = true
    }
  }
  return { additions, deletions, hasStats }
}

/** Message text after the subject line (empty when the commit is one-line). */
export function commitMessageBody(message: string | undefined): string {
  if (!message) return ''
  const idx = message.indexOf('\n')
  if (idx < 0) return ''
  return message.slice(idx + 1).trim()
}

export type DiffLineKind = 'add' | 'del' | 'hunk' | 'meta' | 'context'

/** Classify one unified-diff line for lightweight syntax tinting. */
export function diffLineKind(line: string): DiffLineKind {
  if (line.startsWith('@@')) return 'hunk'
  if (
    line.startsWith('diff --git') ||
    line.startsWith('index ') ||
    line.startsWith('+++') ||
    line.startsWith('---') ||
    line.startsWith('new file') ||
    line.startsWith('deleted file') ||
    line.startsWith('rename ') ||
    line.startsWith('similarity ')
  ) {
    return 'meta'
  }
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'del'
  return 'context'
}

/** Split a path into a muted directory prefix and an emphasised file name. */
export function splitFilePath(path: string): { dir: string; name: string } {
  const idx = path.lastIndexOf('/')
  if (idx < 0) return { dir: '', name: path }
  return { dir: path.slice(0, idx + 1), name: path.slice(idx + 1) }
}

/** Next commit row index for ↑/↓ navigation (skips rows that are not selectable). */
export function nextSelectableIndex(
  rows: readonly { selectable: boolean }[],
  from: number,
  direction: 1 | -1,
): number | null {
  for (let i = from + direction; i >= 0 && i < rows.length; i += direction) {
    if (rows[i]?.selectable) return i
  }
  return null
}
