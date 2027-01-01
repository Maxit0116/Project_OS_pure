const SECRET_KEYS = ["apiKey", "token", "password", "secret"];

/** BUG: only redacts exact top-level keys; misses nested + partial strings. */
export function redactValue(key: string, value: unknown): unknown {
  if (SECRET_KEYS.includes(key) && typeof value === "string") {
    return "[REDACTED]";
  }
  return value;
}

export function redactObject(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    out[k] = redactValue(k, v);
  }
  return out;
}

export function redactText(text: string, secrets: string[]): string {
  // BUG: no-op.
  void secrets;
  return text;
}
