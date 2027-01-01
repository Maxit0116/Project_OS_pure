import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ensureCorpProxyProcessEnv,
  getProviderProxyDispatcher,
  resetProviderProxyDispatcherCacheForTests,
} from "../provider-proxy-dispatch.js";

afterEach(() => {
  resetProviderProxyDispatcherCacheForTests();
  vi.unstubAllEnvs();
});

describe("provider-proxy-dispatch", () => {
  it("writes canonical uppercase proxy / CA keys onto process.env", () => {
    vi.stubEnv("http_proxy", "http://proxy:8080");
    vi.stubEnv("NODE_EXTRA_CA_CERTS", "/certs/corp.pem");
    const resolved = ensureCorpProxyProcessEnv();
    expect(resolved.HTTP_PROXY).toBe("http://proxy:8080");
    expect(process.env.HTTP_PROXY).toBe("http://proxy:8080");
    expect(process.env.NODE_EXTRA_CA_CERTS).toBe("/certs/corp.pem");
  });

  it("returns a ProxyAgent dispatcher when a proxy applies", () => {
    vi.stubEnv("HTTPS_PROXY", "http://127.0.0.1:9");
    const dispatcher = getProviderProxyDispatcher("https://api.openai.com/v1/models");
    expect(dispatcher).toBeDefined();
    // Cached for the same proxy URL.
    expect(getProviderProxyDispatcher("https://api.anthropic.com/v1/messages")).toBe(
      dispatcher,
    );
  });

  it("returns undefined when NO_PROXY matches the target", () => {
    vi.stubEnv("HTTPS_PROXY", "http://127.0.0.1:9");
    vi.stubEnv("NO_PROXY", "localhost,127.0.0.1,api.internal.test");
    expect(
      getProviderProxyDispatcher("https://api.internal.test/v1/chat"),
    ).toBeUndefined();
  });
});
