import type { AppConfig, ConfigFile } from "./types.ts";

/**
 * BUG: wrong precedence — file overrides env; nested CLI flags ignored.
 */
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
  // BUG: file last wins over env/cli.
  const merged = {
    ...base,
    ...parts.cli,
    ...parts.env,
    ...parts.file,
    nested: {
      ...base.nested,
      ...parts.cli.nested,
      ...parts.env.nested,
      ...parts.file.nested,
    },
  };
  return merged as AppConfig;
}
