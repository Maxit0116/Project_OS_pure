import { deepClone } from "./deep-clone.ts";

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

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, "");
}

function shouldRedactKey(key: string, keys: readonly string[]): boolean {
  const n = normalizeKey(key);
  return keys.some((k) => normalizeKey(k) === n || n.includes(normalizeKey(k)));
}

/**
 * Recursively redact PII/secret fields.
 * MUST NOT mutate the caller-provided value — always return a deep copy.
 */
export function redactSensitive<T>(
  value: T,
  options: RedactOptions = {},
): T {
  const keys = options.keys ?? DEFAULT_SECRET_KEYS;
  const replacement = options.replacement ?? "[REDACTED]";
  const cloned = deepClone(value);
  return redactInPlace(cloned, keys, replacement) as T;
}

function redactInPlace(
  value: unknown,
  keys: readonly string[],
  replacement: string,
): unknown {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      value[i] = redactInPlace(value[i], keys, replacement);
    }
    return value;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (shouldRedactKey(key, keys)) {
        obj[key] = replacement;
      } else {
        obj[key] = redactInPlace(obj[key], keys, replacement);
      }
    }
    return obj;
  }
  return value;
}

export function defaultSecretKeys(): readonly string[] {
  return DEFAULT_SECRET_KEYS;
}
