/**
 * X11-D — Uniform live-provider config for DeepSeek, Grok Build, and any
 * OpenAI-compatible endpoint.
 *
 * Resolves baseUrl / model / apiKey from a single shape so CLI switching
 * between providers stays consistent. API key **values** are never logged;
 * only env-var **names** appear in display labels and missing-key messages.
 *
 * Defaults mirror `openai-compatible-model.ts` / Grok Build adapter docs so
 * this module stays free of circular imports with the model factory.
 */

export type LiveProviderKind =
  | "deepseek"
  | "openai-compatible"
  | "grok-build";

/** Keep in sync with `DEFAULT_DEEPSEEK_BASE_URL` in openai-compatible-model.ts. */
export const LIVE_DEEPSEEK_DEFAULT_BASE_URL = "https://api.deepseek.com";
/** Keep in sync with `DEFAULT_DEEPSEEK_MODEL` in openai-compatible-model.ts. */
export const LIVE_DEEPSEEK_DEFAULT_MODEL = "deepseek-chat";
export const DEFAULT_GROK_BUILD_BASE_URL = "https://api.cursor.com";
export const DEFAULT_GROK_BUILD_MODEL = "grok-build";

/** Default env var that holds the bearer token for each provider kind. */
export const LIVE_PROVIDER_DEFAULT_API_KEY_ENV: Readonly<
  Record<LiveProviderKind, string>
> = {
  deepseek: "DEEPSEEK_API_KEY",
  "openai-compatible": "OPENAI_COMPAT_API_KEY",
  "grok-build": "GROK_BUILD_API_KEY",
};

export interface LiveProviderConfig {
  kind: LiveProviderKind;
  /** Env var name that supplied (or should supply) the API key — never the value. */
  apiKeyEnvVar: string;
  /** Bearer token when present. Callers must never log this field. */
  apiKey: string | undefined;
  baseUrl: string;
  model: string;
  /** Human-readable label safe for logs / reports (no secrets). */
  displayLabel: string;
}

export interface ResolveLiveProviderConfigInput {
  kind: LiveProviderKind;
  env?: NodeJS.ProcessEnv;
  /** CLI `--base-url` override. */
  baseUrl?: string;
  /** CLI `--model` override. */
  model?: string;
  /**
   * CLI `--api-key-env NAME`: read the key from `process.env[NAME]` instead of
   * the provider default. The flag takes a **variable name**, never a raw key.
   */
  apiKeyEnv?: string;
}

function firstNonEmpty(
  ...values: Array<string | undefined>
): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

function readEnvKey(
  env: NodeJS.ProcessEnv,
  names: readonly string[],
): { apiKey: string | undefined; apiKeyEnvVar: string } {
  for (const name of names) {
    const value = env[name]?.trim();
    if (value) return { apiKey: value, apiKeyEnvVar: name };
  }
  return { apiKey: undefined, apiKeyEnvVar: names[0]! };
}

/**
 * Resolve a live provider's baseUrl / model / apiKey uniformly.
 *
 * Fallback chains (first hit wins):
 * - **deepseek**: `DEEPSEEK_*` only (defaults to api.deepseek.com / deepseek-chat)
 * - **openai-compatible**: `OPENAI_COMPAT_*` → `OPENAI_*` → `DEEPSEEK_*`
 * - **grok-build**: `GROK_BUILD_*` → `CURSOR_API_KEY` for auth; URL default api.cursor.com
 */
export function resolveLiveProviderConfig(
  input: ResolveLiveProviderConfigInput,
): LiveProviderConfig {
  const env = input.env ?? process.env;
  const kind = input.kind;
  const explicitKeyEnv = input.apiKeyEnv?.trim();

  if (explicitKeyEnv) {
    const apiKey = env[explicitKeyEnv]?.trim() || undefined;
    const baseUrl =
      firstNonEmpty(input.baseUrl, env.OPENAI_COMPAT_BASE_URL, env.OPENAI_BASE_URL, env.DEEPSEEK_BASE_URL, env.GROK_BUILD_API_URL) ||
      (kind === "grok-build"
        ? DEFAULT_GROK_BUILD_BASE_URL
        : LIVE_DEEPSEEK_DEFAULT_BASE_URL);
    const model =
      firstNonEmpty(
        input.model,
        env.OPENAI_COMPAT_MODEL,
        env.OPENAI_MODEL,
        env.DEEPSEEK_MODEL,
        env.GROK_BUILD_MODEL,
      ) ||
      (kind === "grok-build"
        ? DEFAULT_GROK_BUILD_MODEL
        : LIVE_DEEPSEEK_DEFAULT_MODEL);
    return {
      kind,
      apiKeyEnvVar: explicitKeyEnv,
      apiKey,
      baseUrl,
      model,
      displayLabel: `${kind} (key=${explicitKeyEnv}, model=${model})`,
    };
  }

  if (kind === "deepseek") {
    const { apiKey, apiKeyEnvVar } = readEnvKey(env, ["DEEPSEEK_API_KEY"]);
    const baseUrl =
      firstNonEmpty(input.baseUrl, env.DEEPSEEK_BASE_URL) ||
      LIVE_DEEPSEEK_DEFAULT_BASE_URL;
    const model =
      firstNonEmpty(input.model, env.DEEPSEEK_MODEL) ||
      LIVE_DEEPSEEK_DEFAULT_MODEL;
    return {
      kind,
      apiKeyEnvVar,
      apiKey,
      baseUrl,
      model,
      displayLabel: `deepseek (key=${apiKeyEnvVar}, model=${model})`,
    };
  }

  if (kind === "openai-compatible") {
    const { apiKey, apiKeyEnvVar } = readEnvKey(env, [
      "OPENAI_COMPAT_API_KEY",
      "OPENAI_API_KEY",
      "DEEPSEEK_API_KEY",
    ]);
    const baseUrl =
      firstNonEmpty(
        input.baseUrl,
        env.OPENAI_COMPAT_BASE_URL,
        env.OPENAI_BASE_URL,
        env.DEEPSEEK_BASE_URL,
      ) || LIVE_DEEPSEEK_DEFAULT_BASE_URL;
    const model =
      firstNonEmpty(
        input.model,
        env.OPENAI_COMPAT_MODEL,
        env.OPENAI_MODEL,
        env.DEEPSEEK_MODEL,
      ) || LIVE_DEEPSEEK_DEFAULT_MODEL;
    return {
      kind,
      apiKeyEnvVar,
      apiKey,
      baseUrl,
      model,
      displayLabel: `openai-compatible (key=${apiKeyEnvVar}, model=${model})`,
    };
  }

  // grok-build
  const { apiKey, apiKeyEnvVar } = readEnvKey(env, [
    "GROK_BUILD_API_KEY",
    "CURSOR_API_KEY",
  ]);
  const baseUrl =
    firstNonEmpty(input.baseUrl, env.GROK_BUILD_API_URL) ||
    DEFAULT_GROK_BUILD_BASE_URL;
  const model =
    firstNonEmpty(input.model, env.GROK_BUILD_MODEL) || DEFAULT_GROK_BUILD_MODEL;
  return {
    kind: "grok-build",
    apiKeyEnvVar,
    apiKey,
    baseUrl,
    model,
    displayLabel: `grok-build (key=${apiKeyEnvVar}, model=${model})`,
  };
}

/**
 * Map a CLI / resolve-runner alias onto a {@link LiveProviderKind}.
 * Returns `null` for mock / tool-loop / CLI-binary runners.
 */
export function liveProviderKindForAlias(
  alias: string,
): LiveProviderKind | null {
  switch (alias.trim().toLowerCase()) {
    case "deepseek":
    case "deepseek-baseline":
    case "tiered-router":
      return "deepseek";
    case "openai-compatible":
      return "openai-compatible";
    case "grok-build":
    case "path-c-grok-build":
      return "grok-build";
    default:
      return null;
  }
}

/** CI-safe missing-key message — names the env var, never a secret value. */
export function missingLiveApiKeyMessage(config: LiveProviderConfig): string {
  return `${config.apiKeyEnvVar} is unset; skipping live ${config.kind} eval`;
}

/**
 * Safe summary for reports / CLI — strips any accidental secret-shaped tokens.
 * Never include `config.apiKey` in the returned string.
 */
export function formatLiveProviderSummary(config: LiveProviderConfig): string {
  return [
    `provider=${config.kind}`,
    `apiKeyEnv=${config.apiKeyEnvVar}`,
    `apiKeySet=${config.apiKey ? "yes" : "no"}`,
    `baseUrl=${config.baseUrl}`,
    `model=${config.model}`,
  ].join(" ");
}
