import { redactSensitive } from "../core/redact.ts";
import type { Logger } from "../core/logger.ts";
import type { CliResult } from "./types.ts";

/**
 * Emit diagnostics for operator review.
 * All structured fields MUST be redacted without mutating the input bag.
 */
export function diagnose(
  bag: Record<string, unknown>,
  logger: Logger,
): CliResult {
  const safe = redactSensitive(bag);
  logger.info("diagnose", safe);
  return {
    ok: true,
    output: JSON.stringify(safe, null, 2),
    data: safe,
  };
}
