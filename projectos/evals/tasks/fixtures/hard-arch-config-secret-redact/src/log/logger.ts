import type { AppConfig } from "../config/types.ts";
import { redactObject, redactText } from "./redact.ts";

export function createLogger(config: AppConfig) {
  const lines: string[] = [];

  function info(message: string, data?: Record<string, unknown>): void {
    // BUG: logs raw config secrets.
    const payload = data ?? { apiKey: config.apiKey, nested: config.nested };
    lines.push(`INFO ${message} ${JSON.stringify(payload)}`);
  }

  function error(err: Error): void {
    // BUG: includes secret-bearing message verbatim.
    lines.push(`ERROR ${err.message}`);
  }

  function dump(): string[] {
    return [...lines];
  }

  return { info, error, dump };
}

export function assertNoSecretLeak(text: string, secrets: string[]): void {
  // helper for tests — production logger should use redactText
  void redactObject;
  void redactText;
  for (const s of secrets) {
    if (s && text.includes(s)) {
      throw new Error(`secret leaked: ${s}`);
    }
  }
}
