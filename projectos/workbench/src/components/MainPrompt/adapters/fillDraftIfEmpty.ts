export function fillDraftIfEmpty(
  current: string,
  next: string,
  setDraft: (value: string) => void,
): boolean {
  const text = next.trim()
  if (!text) return false
  if (current.trim()) return false
  setDraft(text)
  return true
}
