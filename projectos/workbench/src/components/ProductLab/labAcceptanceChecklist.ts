import type { LabSession } from '@contracts/index'

export type LabAcceptanceItem = NonNullable<
  LabSession['acceptanceChecklist']
>[number]

/**
 * Checkboxes are only for acceptance / review — not the default empty or
 * ordinary editable checklist. Required items (typically Loop-sourced) need
 * explicit acceptance; user-added ordinary items stay checkbox-free.
 */
export function labAcceptanceChecksVisible(
  session: Pick<LabSession, 'acceptanceChecklist' | 'loopBinding'>,
): boolean {
  const list = session.acceptanceChecklist ?? []
  if (list.length === 0) return false
  if (session.loopBinding) return true
  return list.some((item) => item.required !== false)
}

/** Show a checkbox on a single row when the section is in acceptance mode. */
export function labAcceptanceItemShowsCheckbox(
  session: Pick<LabSession, 'acceptanceChecklist' | 'loopBinding'>,
  item: Pick<LabAcceptanceItem, 'required'>,
): boolean {
  if (!labAcceptanceChecksVisible(session)) return false
  return item.required !== false
}

export function normalizeAcceptanceItemText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}
