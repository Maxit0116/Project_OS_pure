import type { ConfigV1, ConfigV2 } from "./types.ts";

export class ConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigValidationError";
  }
}

/** BUG: too permissive — accepts negative ports and missing name. */
export function assertV1(raw: unknown): ConfigV1 {
  const r = raw as ConfigV1;
  return { version: 1, name: r.name, port: r.port, features: r.features };
}

export function assertV2(raw: unknown): ConfigV2 {
  const r = raw as ConfigV2;
  return {
    version: 2,
    name: r.name,
    listen: r.listen,
    features: r.features ?? [],
  };
}
