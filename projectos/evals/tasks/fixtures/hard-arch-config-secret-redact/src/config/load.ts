import type { AppConfig, ConfigFile } from "./types.ts";
import { mergeConfig } from "./merge.ts";

export function parseEnv(env: Record<string, string | undefined>): ConfigFile {
  const out: ConfigFile = {};
  if (env.APP_HOST) out.host = env.APP_HOST;
  if (env.APP_PORT) out.port = Number(env.APP_PORT);
  if (env.APP_API_KEY) out.apiKey = env.APP_API_KEY;
  const nested: { region?: string; token?: string } = {};
  if (env.APP_REGION) nested.region = env.APP_REGION;
  if (env.APP_TOKEN) nested.token = env.APP_TOKEN;
  if (nested.region !== undefined || nested.token !== undefined) {
    out.nested = nested;
  }
  return out;
}

export function parseCli(argv: string[]): ConfigFile {
  const out: ConfigFile = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!;
    const next = argv[i + 1];
    if (a === "--host" && next) {
      out.host = next;
      i += 1;
    } else if (a === "--port" && next) {
      out.port = Number(next);
      i += 1;
    } else if (a === "--api-key" && next) {
      out.apiKey = next;
      i += 1;
    } else if (a === "--region" && next) {
      // BUG: writes top-level instead of nested.
      (out as { region?: string }).region = next;
      i += 1;
    } else if (a === "--token" && next) {
      (out as { token?: string }).token = next;
      i += 1;
    }
  }
  return out;
}

export function loadConfig(input: {
  file: ConfigFile;
  env: Record<string, string | undefined>;
  argv: string[];
}): AppConfig {
  return mergeConfig({
    file: input.file,
    env: parseEnv(input.env),
    cli: parseCli(input.argv),
  });
}
