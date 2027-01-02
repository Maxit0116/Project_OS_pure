import type { AppConfig } from "../config/types.ts";
import { redactObject, redactText } from "./redact.ts";

export function createLogger(config: AppConfig) {
  const lines: string[] = [];
  const secrets = [config.apiKey, config.nested.token].filter(Boolean);

  function info(message: string, data?: Record<string, unknown>): void {
    const payload = redactObject(
      data ?? { apiKey: config.apiKey, nested: config.nested },
    );
    lines.push(
      `INFO ${redactText(message, secrets)} ${redactText(JSON.stringify(payload), secrets)}`,
    );
  }

  function error(err: Error): void {
    lines.push(`ERROR ${redactText(err.message, secrets)}`);
  }

  function dump(): string[] {
    return [...lines];
  }

  return { info, error, dump };
}

export function assertNoSecretLeak(text: string, secrets: string[]): void {
  for (const s of secrets) {
    if (s && text.includes(s)) {
      throw new Error(`secret leaked: ${s}`);
    }
  }
}
