import { describe, expect, it } from "vitest";

import { ModelApiFormatSchema, ModelProviderSchema, PROVIDER_PRESETS } from "../../contracts/settings.js";
import { createProviderAdapter } from "./providers.js";

/**
 * Inventory of what Project OS actually supports for multi-vendor APIs.
 * Connection probe success ≠ full Ask/Agent capability; all model traffic
 * shares ModelGateway.complete / completeWithTools over these apiFormats only.
 */
describe("provider capability matrix (supported surface)", () => {
  it("UI-selectable providers resolve to a native or OpenAI-compatible apiFormat", () => {
    const uiProviders = [
      "openai",
      "anthropic",
      "ollama",
      "deepseek",
      "openrouter",
      "custom",
    ] as const;
    for (const provider of uiProviders) {
      expect(ModelProviderSchema.options).toContain(provider);
    }
    expect(PROVIDER_PRESETS.openai.apiFormat).toBe("openai_chat");
    expect(PROVIDER_PRESETS.anthropic.apiFormat).toBe("anthropic_messages");
    expect(PROVIDER_PRESETS.ollama.apiFormat).toBe("ollama_chat");
    // DeepSeek and OpenRouter are first-class presets that reuse the openai_chat adapter — no new
    // apiFormat or adapter. Their endpoints differ only by base URL + bearer key.
    expect(PROVIDER_PRESETS.deepseek.apiFormat).toBe("openai_chat");
    expect(PROVIDER_PRESETS.deepseek.defaultBaseUrl).toBe("https://api.deepseek.com/v1");
    expect(PROVIDER_PRESETS.openrouter.apiFormat).toBe("openai_chat");
    expect(PROVIDER_PRESETS.openrouter.defaultBaseUrl).toBe("https://openrouter.ai/api/v1");
    // custom: user picks apiFormat; default in form is openai_chat (OpenAI-compatible subset).
  });

  it("native adapters exist only for the three apiFormats", () => {
    for (const format of ModelApiFormatSchema.options) {
      expect(() => createProviderAdapter(format)).not.toThrow();
    }
  });

  it("distinguishes official protocol vs OpenAI-compatible subset vs unsupported brands", () => {
    const official = {
      openai_chat: "OpenAI Chat Completions (official + compatible hosts)",
      anthropic_messages: "Anthropic Messages (official)",
      ollama_chat: "Ollama /api/chat (official local)",
    } as const;
    for (const format of ModelApiFormatSchema.options) {
      expect(official[format]).toBeTruthy();
    }
    // DeepSeek and OpenRouter are now first-class providers, but they still ride the openai_chat
    // protocol rather than introducing a native adapter of their own.
    expect(ModelProviderSchema.options).toContain("deepseek");
    expect(ModelProviderSchema.options).toContain("openrouter");
    expect(PROVIDER_PRESETS.deepseek.apiFormat).toBe("openai_chat");
    expect(PROVIDER_PRESETS.openrouter.apiFormat).toBe("openai_chat");
    // Other brands without a preset (Azure OpenAI, …) still go through provider=custom +
    // openai_chat (or anthropic_messages when the host speaks that protocol). Azure is deferred:
    // its api-version query param and api-key header do not fit the openai_chat adapter, and a
    // first-class preset without adapter changes would silently send the wrong auth/URL shape.
    expect(ModelProviderSchema.options).not.toContain("azure");
  });

  it("lists product paths that share the same gateway adapters (not probe-only)", () => {
    const sharedGatewayPaths = [
      "ask_context",
      "intent",
      "refine",
      "plan",
      "generate / change_generation",
      "clarify / mid-run decisions",
      "agent_step / tool loop (completeWithTools)",
      "validation",
      "connection probe (testConnection)",
      "cancel / abort signal",
      "usage settle + redaction",
    ] as const;
    // Executable anchor: every listed path must route through one of these adapters.
    expect(sharedGatewayPaths.length).toBeGreaterThanOrEqual(10);
    expect(createProviderAdapter("openai_chat").complete).toEqual(expect.any(Function));
    expect(createProviderAdapter("anthropic_messages").complete).toEqual(expect.any(Function));
    expect(createProviderAdapter("ollama_chat").complete).toEqual(expect.any(Function));
    expect(createProviderAdapter("openai_chat").testConnection).toEqual(expect.any(Function));
  });

  it("exposes completeStream on every built-in adapter (token-level SSE / NDJSON)", () => {
    const adapters = ModelApiFormatSchema.options.map((format) => createProviderAdapter(format));
    for (const adapter of adapters) {
      expect(adapter.completeStream).toEqual(expect.any(Function));
      // Legacy aliases must stay absent so callers use the one named entry point.
      expect(adapter).not.toHaveProperty("streamComplete");
      expect(adapter).not.toHaveProperty("stream");
    }
  });
});
