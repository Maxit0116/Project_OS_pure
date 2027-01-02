import type { AppConfig, ConfigFile } from "./types.ts";

/** Precedence: CLI > env > file > defaults. */
export function mergeConfig(parts: {
  file: ConfigFile;
  env: ConfigFile;
  cli: ConfigFile;
}): AppConfig {
  const base: AppConfig = {
    host: "localhost",
    port: 3000,
    apiKey: "",
    nested: { region: "us", token: "" },
  };
  return {
    ...base,
    ...parts.file,
    ...parts.env,
    ...parts.cli,
    nested: {
      ...base.nested,
      ...(parts.file.nested ?? {}),
      ...(parts.env.nested ?? {}),
      ...(parts.cli.nested ?? {}),
    },
  };
}
