const DEFAULT_SECRET_KEYS = [
  "password",
  "secret",
  "token",
  "apiKey",
  "api_key",
  "authorization",
  "ssn",
  "email",
  "phone",
] as const;

export type RedactOptions = {
  keys?: readonly string[];
  replacement?: string;
};

function shouldRedactKey(key: string, keys: readonly string[]): boolean {
  return keys.includes(key as (typeof DEFAULT_SECRET_KEYS)[number]);
}

/** BUG: mutates caller object; not recursive; exact key match only. */
export function redactSensitive<T>(
  value: T,
  options: RedactOptions = {},
): T {
  const keys = options.keys ?? DEFAULT_SECRET_KEYS;
  const replacement = options.replacement ?? "[REDACTED]";
  if (!value || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (shouldRedactKey(key, keys)) {
      obj[key] = replacement;
    }
  }
  return value;
}

export function defaultSecretKeys(): readonly string[] {
  return DEFAULT_SECRET_KEYS;
}
