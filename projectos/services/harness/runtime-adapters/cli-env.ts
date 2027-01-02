/**
 * Scrubbed child-process environment for native CLI / ACP adapters.
 *
 * Never copies the full parent `process.env` — that would leak unrelated
 * secrets (cloud tokens, GitHub PATs, CI credentials) into coding engines.
 * Callers opt in to extra keys via `overrides` (e.g. workspace-scoped API keys).
 */

/** Safe OS / locale / temp keys always eligible for passthrough when set. */
export const CLI_ENV_SYSTEM_ALLOWLIST = [
  "PATH",
  "PATHEXT",
  "HOME",
  "USER",
  "USERPROFILE",
  "LOGNAME",
  "SHELL",
  "PWD",
  "OLDPWD",
  "LANG",
  "LANGUAGE",
  "LC_ALL",
  "LC_CTYPE",
  "LC_MESSAGES",
  "TERM",
  "TERMINFO",
  "COLORTERM",
  "TMPDIR",
  "TMP",
  "TEMP",
  "TZ",
  "DISPLAY",
  "XDG_RUNTIME_DIR",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "SystemRoot",
  "SYSTEMROOT",
  "ComSpec",
  "COMSPEC",
  "WINDIR",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "OS",
] as const;

/**
 * Provider / CLI auth keys that coding engines need when present in the parent
 * environment. Unrelated secrets (AWS_*, GITHUB_TOKEN, CI tokens, …) stay out.
 */
export const CLI_ENV_AUTH_ALLOWLIST = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_API_KEY",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CONFIG_DIR",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "OPENAI_ORG_ID",
  "OPENAI_ORGANIZATION",
  "CODEX_API_KEY",
  "CODEX_HOME",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_GENAI_API_KEY",
  "XAI_API_KEY",
  "GROK_API_KEY",
] as const;

const DEFAULT_ALLOWLIST = new Set<string>([
  ...CLI_ENV_SYSTEM_ALLOWLIST,
  ...CLI_ENV_AUTH_ALLOWLIST,
]);

export interface BuildSanitizedCliEnvOptions {
  /** Parent env to scrub (defaults to `process.env`). */
  base?: NodeJS.ProcessEnv;
  /** Explicit extras merged on top (always win; use for test / workspace keys). */
  overrides?: NodeJS.ProcessEnv;
  /** Extra allowlisted key names (case-sensitive) drawn from `base`. */
  extraAllowlist?: readonly string[];
  /**
   * When true, skip copying auth allowlist keys from `base` (still honor
   * `overrides`). Useful for hermetic tests.
   */
  omitAuthFromBase?: boolean;
}

/**
 * Build a child env that only contains allowlisted keys from the parent plus
 * any explicit overrides. Values are never logged.
 */
export function buildSanitizedCliEnv(
  options: BuildSanitizedCliEnvOptions = {},
): NodeJS.ProcessEnv {
  const base = options.base ?? process.env;
  const allow = new Set(DEFAULT_ALLOWLIST);
  for (const key of options.extraAllowlist ?? []) {
    if (key) allow.add(key);
  }

  const out: NodeJS.ProcessEnv = {};
  for (const key of allow) {
    if (options.omitAuthFromBase && (CLI_ENV_AUTH_ALLOWLIST as readonly string[]).includes(key)) {
      continue;
    }
    const value = base[key];
    if (typeof value === "string" && value.length > 0) {
      out[key] = value;
    }
  }

  if (options.overrides) {
    for (const [key, value] of Object.entries(options.overrides)) {
      if (value === undefined || value === null) {
        delete out[key];
        continue;
      }
      if (typeof value === "string") {
        if (value.length === 0) delete out[key];
        else out[key] = value;
      }
    }
  }

  // Ensure PATH exists so `which` / absolute binaries remain resolvable.
  if (!out.PATH && typeof base.PATH === "string" && base.PATH) {
    out.PATH = base.PATH;
  }

  return out;
}
