/**
 * Milestone X12-B — SecretRedactionMiddleware
 *
 * Unified redactor for outbound LLM prompts, tool outputs, and persisted
 * trajectories / logs. Replaces high-confidence secrets with `<REDACTED:TYPE>`.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type SecretRedactionType =
  | "AWS_KEY"
  | "GITHUB_TOKEN"
  | "API_KEY"
  | "STRIPE_KEY"
  | "JWT"
  | "PEM_PRIVATE_KEY"
  | "BEARER_TOKEN"
  | "ENV_SECRET";

export interface SecretRedactionMiddlewareOptions {
  /** Extra secret values (e.g. loaded from `.env`) to scrub verbatim. */
  envSecrets?: Iterable<string>;
  /** When set, automatically load common project `.env*` files. */
  workspaceRoot?: string;
}

interface PatternRule {
  type: SecretRedactionType;
  pattern: RegExp;
}

const STATIC_RULES: readonly PatternRule[] = [
  {
    type: "PEM_PRIVATE_KEY",
    pattern:
      /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----|$)/gu,
  },
  {
    type: "AWS_KEY",
    pattern: /\bAKIA[0-9A-Z]{16}\b/gu,
  },
  {
    type: "GITHUB_TOKEN",
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/gu,
  },
  {
    type: "GITHUB_TOKEN",
    pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/gu,
  },
  {
    type: "STRIPE_KEY",
    pattern: /\brk_(?:live|test)_[A-Za-z0-9]{16,}\b/gu,
  },
  {
    type: "API_KEY",
    // OpenAI / DeepSeek / Anthropic-style secret keys (sk-...).
    pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/gu,
  },
  {
    type: "JWT",
    pattern: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}\b/gu,
  },
  {
    type: "BEARER_TOKEN",
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/giu,
  },
];

const ENV_FILE_CANDIDATES = [
  ".env",
  ".env.local",
  ".env.development",
  ".env.production",
  ".env.development.local",
  ".env.production.local",
] as const;

const MIN_ENV_SECRET_LENGTH = 8;

/** Placeholder written in place of a matched secret. Idempotent under re-runs. */
export function redactionPlaceholder(type: SecretRedactionType): string {
  return `<REDACTED:${type}>`;
}

function clonePattern(pattern: RegExp): RegExp {
  return new RegExp(pattern.source, pattern.flags);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * Parse KEY=VALUE pairs from a dotenv-style body. Only returns values that look
 * secret-like (long enough, not empty / placeholder).
 */
export function parseEnvSecretValues(body: string): string[] {
  const secrets: string[] = [];
  for (const rawLine of body.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const matched = /^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.*)$/u.exec(
      line,
    );
    if (!matched) continue;
    let value = matched[1] ?? "";
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    value = value.trim();
    if (value.length < MIN_ENV_SECRET_LENGTH) continue;
    if (/^<\s*REDACTED:/iu.test(value)) continue;
    if (/^(true|false|null|undefined|\d+)$/iu.test(value)) continue;
    secrets.push(value);
  }
  return secrets;
}

export class SecretRedactionMiddleware {
  private readonly envSecrets = new Set<string>();

  constructor(options: SecretRedactionMiddlewareOptions = {}) {
    if (options.envSecrets) {
      for (const value of options.envSecrets) {
        this.addEnvSecret(value);
      }
    }
    if (options.workspaceRoot) {
      this.loadProjectEnv(options.workspaceRoot);
    }
  }

  /** Register an additional secret value for verbatim scrubbing. */
  addEnvSecret(value: string): void {
    const trimmed = value.trim();
    if (trimmed.length < MIN_ENV_SECRET_LENGTH) return;
    if (/^<\s*REDACTED:/iu.test(trimmed)) return;
    this.envSecrets.add(trimmed);
  }

  /** Load secrets from an explicit dotenv file path (no-op if missing). */
  loadEnvFile(filePath: string): void {
    try {
      if (!existsSync(filePath)) return;
      for (const value of parseEnvSecretValues(readFileSync(filePath, "utf8"))) {
        this.addEnvSecret(value);
      }
    } catch {
      // Missing / unreadable env files must never crash redaction.
    }
  }

  /** Load common project `.env*` files under `workspaceRoot`. */
  loadProjectEnv(workspaceRoot: string): void {
    for (const name of ENV_FILE_CANDIDATES) {
      this.loadEnvFile(join(workspaceRoot, name));
    }
  }

  /** Plain-text scrubbing. Idempotent and crash-free for any string. */
  redactText(text: string): string {
    if (typeof text !== "string" || text.length === 0) return text;
    let out = text;
    for (const rule of STATIC_RULES) {
      out = out.replace(
        clonePattern(rule.pattern),
        redactionPlaceholder(rule.type),
      );
    }
    if (this.envSecrets.size > 0) {
      // Longer secrets first so overlapping values redact as one ENV_SECRET.
      const sorted = [...this.envSecrets].sort((a, b) => b.length - a.length);
      for (const secret of sorted) {
        if (!secret || out.indexOf(secret) === -1) continue;
        out = out.split(secret).join(redactionPlaceholder("ENV_SECRET"));
      }
      // Also catch quoted / assignment forms via regex for safety.
      for (const secret of sorted) {
        try {
          const pattern = new RegExp(escapeRegExp(secret), "gu");
          out = out.replace(pattern, redactionPlaceholder("ENV_SECRET"));
        } catch {
          // Ignore pathological secrets that cannot form a RegExp.
        }
      }
    }
    return out;
  }

  /**
   * Recursively scrub strings inside objects / arrays.
   * Returns a new plain object/array tree; circular references and non-JSON
   * values are left intact (zero-crash).
   */
  redactObject<T>(value: T): T {
    return redactObjectWith(
      value,
      (text) => this.redactText(text),
      new WeakMap(),
    );
  }
}

function redactObjectWith<T>(
  value: T,
  redact: (text: string) => string,
  seen: WeakMap<object, unknown>,
): T {
  try {
    if (value === null || value === undefined) return value;
    const kind = typeof value;
    if (kind === "string") return redact(value as string) as T;
    if (kind !== "object") return value;

    const asObject = value as object;
    if (seen.has(asObject)) return seen.get(asObject) as T;

    if (Array.isArray(value)) {
      const out: unknown[] = [];
      seen.set(asObject, out);
      for (const entry of value) {
        out.push(redactObjectWith(entry, redact, seen));
      }
      return out as T;
    }

    if (
      value instanceof Date ||
      value instanceof RegExp ||
      ArrayBuffer.isView(value) ||
      value instanceof Map ||
      value instanceof Set
    ) {
      seen.set(asObject, value);
      return value;
    }

    const out: Record<string, unknown> = {};
    seen.set(asObject, out);
    for (const [key, child] of Object.entries(
      value as Record<string, unknown>,
    )) {
      out[key] = redactObjectWith(child, redact, seen);
    }
    return out as T;
  } catch {
    return value;
  }
}

let sharedMiddleware: SecretRedactionMiddleware | undefined;

/** Process-wide middleware (no project `.env` until `loadProjectEnv` is called). */
export function getSharedSecretRedactionMiddleware(): SecretRedactionMiddleware {
  if (!sharedMiddleware) {
    sharedMiddleware = new SecretRedactionMiddleware();
  }
  return sharedMiddleware;
}

/** Create a fresh middleware instance (preferred for workspace-scoped env secrets). */
export function createSecretRedactionMiddleware(
  options?: SecretRedactionMiddlewareOptions,
): SecretRedactionMiddleware {
  return new SecretRedactionMiddleware(options);
}

/** Convenience: redact plain text with the shared middleware. */
export function redactText(text: string): string {
  return getSharedSecretRedactionMiddleware().redactText(text);
}

/** Convenience: recursively redact with the shared middleware. */
export function redactObject<T>(value: T): T {
  return getSharedSecretRedactionMiddleware().redactObject(value);
}
