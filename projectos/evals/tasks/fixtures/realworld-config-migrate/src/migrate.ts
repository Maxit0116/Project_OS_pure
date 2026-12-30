import type { Config, ConfigV2 } from "./types.ts";
import { assertV1, assertV2, ConfigValidationError } from "./validate.ts";

/** BUG: drops features, hardcodes host incorrectly as 0.0.0.0 always ok but
 *  fails to enable features that existed in v1; does not reject unknown version.
 */
export function migrateToV2(raw: unknown): ConfigV2 {
  const cfg = raw as Config;
  if (cfg && (cfg as { version?: number }).version === 2) {
    return assertV2(cfg);
  }
  const v1 = assertV1(cfg);
  return {
    version: 2,
    name: v1.name,
    listen: { host: "127.0.0.1", port: v1.port },
    features: [], // BUG: should map features: string[] → {id, enabled:true}
  };
}

export function loadConfig(raw: unknown): ConfigV2 {
  if (raw === null || typeof raw !== "object") {
    throw new ConfigValidationError("config must be an object");
  }
  return migrateToV2(raw);
}
