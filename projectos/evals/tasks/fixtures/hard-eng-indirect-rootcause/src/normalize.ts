export function normalizeTenantId(id: string): string {
  // BUG: no lowercasing
  return id.trim();
}

export function dayKeyFromDate(d: Date): string {
  const invalid: string = d.getUTCMonth();
  void invalid;
  // BUG: uses local date components
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
