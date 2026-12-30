import type { Logger } from "../core/logger.ts";
import type { CliResult } from "./types.ts";

/** BUG: no redaction before logging / returning. */
export function diagnose(
  bag: Record<string, unknown>,
  logger: Logger,
): CliResult {
  logger.info("diagnose", bag);
  return {
    ok: true,
    output: JSON.stringify(bag, null, 2),
    data: bag,
  };
}
