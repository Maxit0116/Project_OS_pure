/** BUG: does not collapse .. — classic traversal. */
export function normalizePosix(path: string): string {
  return path.replace(/\/\./g, "");
}
