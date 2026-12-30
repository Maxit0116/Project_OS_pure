import type { ConfigV1, ConfigV2 } from "./types.ts";

export class ConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigValidationError";
  }
}

function assertPort(port: unknown): number {
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigValidationError("invalid port");
  }
  return port;
}

function assertName(name: unknown): string {
  if (typeof name !== "string" || name.trim().length === 0) {
    throw new ConfigValidationError("invalid name");
  }
  return name;
}

export function assertV1(raw: unknown): ConfigV1 {
  if (!raw || typeof raw !== "object") {
    throw new ConfigValidationError("config must be an object");
  }
  const r = raw as Record<string, unknown>;
  if (r.version !== 1) throw new ConfigValidationError("expected version 1");
  const features = r.features;
  if (features !== undefined) {
    if (!Array.isArray(features) || features.some((f) => typeof f !== "string")) {
      throw new ConfigValidationError("invalid features");
    }
  }
  return {
    version: 1,
    name: assertName(r.name),
    port: assertPort(r.port),
    ...(features !== undefined ? { features: features as string[] } : {}),
  };
}

export function assertV2(raw: unknown): ConfigV2 {
  if (!raw || typeof raw !== "object") {
    throw new ConfigValidationError("config must be an object");
  }
  const r = raw as Record<string, unknown>;
  if (r.version !== 2) throw new ConfigValidationError("expected version 2");
  const listen = r.listen;
  if (!listen || typeof listen !== "object") {
    throw new ConfigValidationError("invalid listen");
  }
  const l = listen as Record<string, unknown>;
  if (typeof l.host !== "string" || l.host.length === 0) {
    throw new ConfigValidationError("invalid host");
  }
  const features = r.features;
  if (!Array.isArray(features)) throw new ConfigValidationError("invalid features");
  const normalized = features.map((f) => {
    if (!f || typeof f !== "object") throw new ConfigValidationError("invalid feature");
    const fr = f as Record<string, unknown>;
    if (typeof fr.id !== "string" || typeof fr.enabled !== "boolean") {
      throw new ConfigValidationError("invalid feature");
    }
    return { id: fr.id, enabled: fr.enabled };
  });
  return {
    version: 2,
    name: assertName(r.name),
    listen: { host: l.host, port: assertPort(l.port) },
    features: normalized,
  };
}
