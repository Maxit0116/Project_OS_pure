import { describe, expect, it } from "vitest";

import {
  DEFAULT_PHASE_EFFORT,
  DEFAULT_PHASE_TIERS,
  DEFAULT_PROVIDER_MODELS,
  ModelTierRouter,
  createModelTierRouter,
} from "./router.js";
import { MODEL_PHASES } from "./types.js";

describe("ModelTierRouter", () => {
  it("requires a non-empty primaryModelId", () => {
    expect(() => new ModelTierRouter({ primaryModelId: "  " })).toThrow(
      /primaryModelId/i,
    );
  });

  it("routes each phase to the default capability tier + effort", () => {
    const router = createModelTierRouter({
      primaryModelId: "primary-model",
      primaryProvider: "anthropic",
    });

    for (const phase of MODEL_PHASES) {
      const selection = router.route({ phase });
      expect(selection.phase).toBe(phase);
      expect(selection.tier).toBe(DEFAULT_PHASE_TIERS[phase]);
      expect(selection.effort).toBe(DEFAULT_PHASE_EFFORT[phase]);
      expect(selection.provider).toBe("anthropic");
      expect(selection.modelId).toBe(
        DEFAULT_PROVIDER_MODELS.anthropic?.[selection.tier],
      );
      expect(selection.usedFallback).toBe(false);
    }
  });

  it("honors per-role modelId / effort / provider overrides", () => {
    const router = createModelTierRouter({
      primaryModelId: "primary-model",
      primaryProvider: "openai",
      roles: {
        planner: {
          modelId: "o3-pro",
          effort: "high",
          maxOutputTokens: 8_192,
        },
        summarizer: {
          provider: "anthropic",
          tier: "fast",
          effort: "off",
        },
      },
    });

    const planner = router.route({ phase: "planner" });
    expect(planner.modelId).toBe("o3-pro");
    expect(planner.effort).toBe("high");
    expect(planner.maxOutputTokens).toBe(8_192);
    expect(planner.usedFallback).toBe(false);

    const summarizer = router.route({ phase: "summarizer" });
    expect(summarizer.provider).toBe("anthropic");
    expect(summarizer.modelId).toBe(DEFAULT_PROVIDER_MODELS.anthropic?.fast);
    expect(summarizer.effort).toBe("off");
  });

  it("maps provider-agnostic tiers for openai and auto", () => {
    const openai = createModelTierRouter({
      primaryModelId: "fallback",
      primaryProvider: "openai",
    });
    expect(openai.route({ phase: "coder" }).modelId).toBe(
      DEFAULT_PROVIDER_MODELS.openai?.balanced,
    );

    const auto = createModelTierRouter({
      primaryModelId: "fallback",
      primaryProvider: "auto",
    });
    expect(auto.route({ phase: "verifier" }).modelId).toBe(
      DEFAULT_PROVIDER_MODELS.auto?.balanced,
    );
  });

  it("falls back to primary when provider mapping is missing", () => {
    // Empty-string mapping clears the built-in default for that tier.
    const custom = createModelTierRouter({
      primaryModelId: "primary-model",
      primaryProvider: "anthropic",
      providerModels: {
        anthropic: {
          fast: "a",
          balanced: "b",
          deep: "",
        },
      },
    });
    const selection = custom.route({ phase: "planner" });
    expect(selection.tier).toBe("deep");
    expect(selection.modelId).toBe("primary-model");
    expect(selection.usedFallback).toBe(true);
    expect(selection.fallbackReason).toBe("missing_provider_mapping");
  });

  it("preferLowerCost steps the tier down once", () => {
    const router = createModelTierRouter({
      primaryModelId: "primary-model",
      primaryProvider: "anthropic",
    });
    const deep = router.route({ phase: "planner" });
    expect(deep.tier).toBe("deep");
    const cheaper = router.route({ phase: "planner", preferLowerCost: true });
    expect(cheaper.tier).toBe("balanced");
    expect(cheaper.modelId).toBe(DEFAULT_PROVIDER_MODELS.anthropic?.balanced);

    const alreadyFast = router.route({
      phase: "summarizer",
      preferLowerCost: true,
    });
    expect(alreadyFast.tier).toBe("fast");
  });

  it("forceFallback / fallbackToPrimary always return primary", () => {
    const router = createModelTierRouter({
      primaryModelId: "primary-model",
      primaryProvider: "openai",
    });
    const forced = router.route({
      phase: "coder",
      forceFallback: true,
      fallbackReason: "rate_limit",
    });
    expect(forced.modelId).toBe("primary-model");
    expect(forced.usedFallback).toBe(true);
    expect(forced.fallbackReason).toBe("rate_limit");

    const explicit = router.fallbackToPrimary("verifier", "server_error");
    expect(explicit.modelId).toBe("primary-model");
    expect(explicit.fallbackReason).toBe("server_error");
  });

  it("shouldFallbackOnError defaults to true and can be disabled", () => {
    expect(
      createModelTierRouter({ primaryModelId: "p" }).shouldFallbackOnError(),
    ).toBe(true);
    expect(
      createModelTierRouter({
        primaryModelId: "p",
        fallbackToPrimaryOnError: false,
      }).shouldFallbackOnError(),
    ).toBe(false);
  });
});
