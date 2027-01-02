import { describe, expect, it } from "vitest";

import {
  buildChildProcessProxyEnv,
  resolveCorpProxyEnv,
  selectProxyUrlForTarget,
  shouldBypassProxy,
} from "../corp-proxy-env.js";

describe("CorpProxyEnv", () => {
  it("resolves proxy keys case-insensitively into canonical uppercase", () => {
    const resolved = resolveCorpProxyEnv({
      http_proxy: "http://proxy.corp:8080",
      HTTPS_PROXY: "http://secure-proxy.corp:8443",
      all_proxy: "socks5://socks.corp:1080",
      No_Proxy: "localhost,127.0.0.1,.corp.internal",
      node_extra_ca_certs: "/etc/ssl/corp-root.pem",
    });

    expect(resolved).toEqual({
      HTTP_PROXY: "http://proxy.corp:8080",
      HTTPS_PROXY: "http://secure-proxy.corp:8443",
      ALL_PROXY: "socks5://socks.corp:1080",
      NO_PROXY: "localhost,127.0.0.1,.corp.internal",
      NODE_EXTRA_CA_CERTS: "/etc/ssl/corp-root.pem",
    });
  });

  it("matches NO_PROXY hosts, wildcards, and CIDR ranges", () => {
    const noProxy =
      "localhost,127.0.0.1,.example.com,*.internal,10.0.0.0/8,192.168.1.0/24";

    expect(shouldBypassProxy("http://localhost:3000/x", noProxy)).toBe(true);
    expect(shouldBypassProxy("https://127.0.0.1/health", noProxy)).toBe(true);
    expect(shouldBypassProxy("https://api.example.com/v1", noProxy)).toBe(true);
    expect(shouldBypassProxy("https://example.com/v1", noProxy)).toBe(true);
    expect(shouldBypassProxy("https://svc.internal/x", noProxy)).toBe(true);
    expect(shouldBypassProxy("https://10.1.2.3/x", noProxy)).toBe(true);
    expect(shouldBypassProxy("https://192.168.1.50/x", noProxy)).toBe(true);
    expect(shouldBypassProxy("https://192.168.2.50/x", noProxy)).toBe(false);
    expect(shouldBypassProxy("https://api.openai.com/v1", noProxy)).toBe(false);
  });

  it("treats NO_PROXY=* as bypass-everything", () => {
    expect(shouldBypassProxy("https://anywhere.example", "*")).toBe(true);
  });

  it("selects scheme-appropriate proxy unless bypassed", () => {
    const env = {
      HTTP_PROXY: "http://proxy:8080",
      HTTPS_PROXY: "http://proxy:8443",
      NO_PROXY: "localhost",
    };
    expect(selectProxyUrlForTarget("https://api.example.com", env)).toBe(
      "http://proxy:8443",
    );
    expect(selectProxyUrlForTarget("http://api.example.com", env)).toBe(
      "http://proxy:8080",
    );
    expect(selectProxyUrlForTarget("http://localhost:9", env)).toBeUndefined();
  });

  it("builds sanitized child-process env without leaking unrelated secrets", () => {
    const child = buildChildProcessProxyEnv({
      env: {
        HTTP_PROXY: "http://proxy:8080",
        no_proxy: "localhost",
        NODE_EXTRA_CA_CERTS: "/certs/ca.pem",
        OPENAI_API_KEY: "sk-should-not-leak",
        PATH: "/usr/bin",
      },
      passthroughKeys: ["PATH"],
      target: "llm",
      base: { LANG: "C" },
    });

    expect(child).toEqual({
      LANG: "C",
      HTTP_PROXY: "http://proxy:8080",
      NO_PROXY: "localhost",
      NODE_EXTRA_CA_CERTS: "/certs/ca.pem",
      PATH: "/usr/bin",
    });
    expect(child.OPENAI_API_KEY).toBeUndefined();
  });
});
