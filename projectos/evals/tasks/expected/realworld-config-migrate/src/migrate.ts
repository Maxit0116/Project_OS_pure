import type { ConfigV2 } from "./types.ts";
import { assertV1, assertV2, ConfigValidationError } from "./validate.ts";

export function migrateToV2(raw: unknown): ConfigV2 {
  if (!raw || typeof raw !== "object") {
    throw new ConfigValidationError("config must be an object");
  }
  const version = (raw as { version?: unknown }).version;
  if (version === 2) return assertV2(raw);
  if (version === 1) {
    const v1 = assertV1(raw);
    return {
      version: 2,
      name: v1.name,
      listen: { host: "127.0.0.1", port: v1.port },
      features: (v1.features ?? []).map((id) => ({ id, enabled: true })),
    };
  }
  throw new ConfigValidationError(`unknown version: ${String(version)}`);
}

export function loadConfig(raw: unknown): ConfigV2 {
  return migrateToV2(raw);
}
