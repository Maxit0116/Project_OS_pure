/** Structured clone for JSON-compatible values (no functions / cycles). */
export function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
