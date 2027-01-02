/**
 * X11-D — Multi-provider live config + offline E2E pipeline regression.
 */
import { describe, expect, it } from "vitest";

import {
  PATH_C_LIVE_56_SUITE_IDS,
  PATH_C_LIVE_56_TASK_COUNT,
  listPathCLive56TaskIds,
  listPathCLive56Tasks,
  validatePathCLive56Manifest,
} from "../path-c-live-56-manifest.js";
import {
  X9_FAILURE_MODE_FIXTURES,
  runOfflinePipelineRegression,
  runOfflineProviderReportSchemaParity,
  runOfflineQuotaFailFastPipeline,
  runOfflineSweBenchRoundTripPipeline,
  runOfflineX9FailureToRegressionPipeline,
} from "../offline-pipeline-regression.js";
import {
  DEFAULT_GROK_BUILD_BASE_URL,
  formatLiveProviderSummary,
  liveProviderKindForAlias,
  missingLiveApiKeyMessage,
  resolveLiveProviderConfig,
} from "../runners/live-provider-config.js";
import {
  canonicalRunnerId,
  createEvalRunnerByAlias,
  normalizeRunnerAlias,
} from "../runners/resolve-runner.js";
import {
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_DEEPSEEK_MODEL,
  redactSecrets,
  resolveOpenAiCompatibleConfig,
} from "../runners/openai-compatible-model.js";
import { PROVIDER_QUOTA_TAXONOMY } from "../provider-quota.js";

describe("X11-D live provider config switching", () => {
  it("resolves DeepSeek / openai-compatible / Grok Build uniformly", () => {
    const deepseek = resolveLiveProviderConfig({
      kind: "deepseek",
      env: {
        DEEPSEEK_API_KEY: " dk-test ",
        DEEPSEEK_BASE_URL: "https://api.deepseek.com",
        DEEPSEEK_MODEL: "deepseek-chat",
      } as NodeJS.ProcessEnv,
    });
    expect(deepseek.apiKey).toBe("dk-test");
    expect(deepseek.apiKeyEnvVar).toBe("DEEPSEEK_API_KEY");
    expect(deepseek.baseUrl).toBe(DEFAULT_DEEPSEEK_BASE_URL);
    expect(deepseek.model).toBe(DEFAULT_DEEPSEEK_MODEL);

    const openai = resolveLiveProviderConfig({
      kind: "openai-compatible",
      env: {
        OPENAI_COMPAT_API_KEY: "sk-compat",
        OPENAI_COMPAT_BASE_URL: "https://example.com/v1",
        OPENAI_COMPAT_MODEL: "my-model",
      } as NodeJS.ProcessEnv,
    });
    expect(openai.apiKeyEnvVar).toBe("OPENAI_COMPAT_API_KEY");
    expect(openai.baseUrl).toBe("https://example.com/v1");
    expect(openai.model).toBe("my-model");

    const grok = resolveLiveProviderConfig({
      kind: "grok-build",
      env: {
        GROK_BUILD_API_KEY: "gb-key",
      } as NodeJS.ProcessEnv,
    });
    expect(grok.apiKeyEnvVar).toBe("GROK_BUILD_API_KEY");
    expect(grok.baseUrl).toBe(DEFAULT_GROK_BUILD_BASE_URL);
    expect(grok.apiKey).toBe("gb-key");
  });

  it("honors --api-key-env style override without logging secrets", () => {
    const config = resolveLiveProviderConfig({
      kind: "openai-compatible",
      apiKeyEnv: "MY_CUSTOM_KEY",
      baseUrl: "https://custom.example/v1",
      model: "custom-model",
      env: { MY_CUSTOM_KEY: "super-secret-value" } as NodeJS.ProcessEnv,
    });
    expect(config.apiKeyEnvVar).toBe("MY_CUSTOM_KEY");
    expect(config.apiKey).toBe("super-secret-value");
    const summary = formatLiveProviderSummary(config);
    expect(summary).toContain("apiKeyEnv=MY_CUSTOM_KEY");
    expect(summary).toContain("apiKeySet=yes");
    expect(summary).not.toContain("super-secret-value");
    expect(missingLiveApiKeyMessage(config)).toContain("MY_CUSTOM_KEY");
    expect(missingLiveApiKeyMessage(config)).not.toContain("super-secret");
  });

  it("falls back openai-compatible → OPENAI_* → DEEPSEEK_*", () => {
    const viaOpenAi = resolveOpenAiCompatibleConfig({
      OPENAI_API_KEY: "sk-openai",
      OPENAI_BASE_URL: "https://api.openai.com",
      OPENAI_MODEL: "gpt-test",
    } as NodeJS.ProcessEnv);
    expect(viaOpenAi.apiKey).toBe("sk-openai");
    expect(viaOpenAi.apiKeyEnvVar).toBe("OPENAI_API_KEY");
    expect(viaOpenAi.baseUrl).toBe("https://api.openai.com");

    const viaDeepseek = resolveLiveProviderConfig({
      kind: "openai-compatible",
      env: { DEEPSEEK_API_KEY: "dk-fallback" } as NodeJS.ProcessEnv,
    });
    expect(viaDeepseek.apiKey).toBe("dk-fallback");
    expect(viaDeepseek.apiKeyEnvVar).toBe("DEEPSEEK_API_KEY");
  });

  it("keeps openai-compatible distinct from deepseek in runner ids", () => {
    expect(normalizeRunnerAlias("openai-compatible")).toBe("openai-compatible");
    expect(canonicalRunnerId("openai-compatible")).toBe("openai-compatible");
    expect(canonicalRunnerId("deepseek")).toBe("deepseek");
    expect(canonicalRunnerId("grok-build")).toBe("grok-build");
    expect(liveProviderKindForAlias("openai-compatible")).toBe(
      "openai-compatible",
    );
    expect(liveProviderKindForAlias("deepseek-baseline")).toBe("deepseek");
    expect(liveProviderKindForAlias("path-c-grok-build")).toBe("grok-build");
    expect(liveProviderKindForAlias("mock")).toBeNull();

    const openaiRunner = createEvalRunnerByAlias("openai-compatible", {
      deepseek: {
        modelOverride: {
          async completeTurn() {
            return { output: "ok", usage: { inputTokens: 1, outputTokens: 1 } };
          },
        },
      },
    });
    expect(openaiRunner.id).toBe("openai-compatible");
  });

  it("redacts secret-shaped tokens from provider error text", () => {
    const raw =
      'Authorization: Bearer sk-abcdefghijklmnop api_key="super-secret-key"';
    const redacted = redactSecrets(raw);
    expect(redacted).not.toContain("sk-abcdefghijklmnop");
    expect(redacted).not.toContain("super-secret-key");
  });
});

describe("X11-D offline quota fail-fast pipeline", () => {
  it("aborts on HTTP 402 with provider_quota_error + invalid_due_to_quota", async () => {
    const result = await runOfflineQuotaFailFastPipeline();
    expect(result.ok).toBe(true);
    expect(result.abortedDueToQuota).toBe(true);
    expect(result.ranTaskCount).toBe(2);
    expect(result.invalidDueToQuotaCount).toBe(2);
    expect(result.primaryTaxonomy).toBe(PROVIDER_QUOTA_TAXONOMY);
    expect(result.report.abortedDueToQuota).toBe(true);
  });
});

describe("X11-D X9 failure-to-regression fixtures", () => {
  it("covers post-green, bash-write missing file, and lock timeout", () => {
    const result = runOfflineX9FailureToRegressionPipeline();
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
    expect(result.fixtures.post_green_rewrite.assertions[0]?.kind).toBe(
      "must_remain_green_after_pass",
    );
    expect(result.fixtures.bash_write_missing_file.assertions[0]?.kind).toBe(
      "must_not_exit_nonzero_on_missing_path",
    );
    expect(result.fixtures.lock_timeout.assertions[0]?.kind).toBe(
      "must_not_timeout_on_lock",
    );
    expect(Object.keys(X9_FAILURE_MODE_FIXTURES).sort()).toEqual([
      "bash_write_missing_file",
      "lock_timeout",
      "post_green_rewrite",
    ]);
  });
});

describe("X11-D SWE-bench JSONL round-trip", () => {
  it("parses JSONL into EvalTaskDefinition schema", () => {
    const result = runOfflineSweBenchRoundTripPipeline();
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
    expect(result.taskCount).toBe(2);
    expect(result.taskIds[0]).toBe("swebench:acme__pager-1");
    expect(result.taskIds[1]).toBe("swebench:acme__lock-2");
  });
});

describe("X11-D 56-task Path C live manifest", () => {
  it("locks 7 suites, 56 unique task ids, and valid fixtures", () => {
    expect(PATH_C_LIVE_56_SUITE_IDS).toHaveLength(7);
    expect(PATH_C_LIVE_56_TASK_COUNT).toBe(56);
    const tasks = listPathCLive56Tasks();
    expect(tasks).toHaveLength(56);
    expect(listPathCLive56TaskIds()).toHaveLength(56);
    expect(new Set(listPathCLive56TaskIds()).size).toBe(56);

    const report = validatePathCLive56Manifest();
    expect(report.ok).toBe(true);
    expect(report.taskCount).toBe(56);
    expect(report.uniqueTaskIds).toBe(true);
    expect(report.duplicateTaskIds).toEqual([]);
    expect(report.fixtureIssues).toEqual([]);
    expect(report.suiteIds).toEqual([...PATH_C_LIVE_56_SUITE_IDS]);
  });
});

describe("X11-D provider A/B report schema parity", () => {
  it("keeps EvalReport + A/B schemas identical across deepseek vs openai-compatible", () => {
    const result = runOfflineProviderReportSchemaParity();
    expect(result.violations).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.deepseekRunnerId).toBe("deepseek");
    expect(result.openaiCompatibleRunnerId).toBe("openai-compatible");
    expect(result.schemaVersionsMatch).toBe(true);
    expect(result.abSchemaVersion).toBe(1);
  });
});

describe("X11-D full offline pipeline regression", () => {
  it("passes end-to-end without live API calls", async () => {
    const report = await runOfflinePipelineRegression();
    expect(report.quotaFailFast.ok).toBe(true);
    expect(report.failureToRegression.ok).toBe(true);
    expect(report.sweBenchRoundTrip.ok).toBe(true);
    expect(report.pathCLive56.ok).toBe(true);
    expect(report.providerSchemaParity.ok).toBe(true);
    expect(report.ok).toBe(true);
  });
});
