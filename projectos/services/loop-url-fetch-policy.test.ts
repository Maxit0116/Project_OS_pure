import { describe, expect, it } from "vitest";
import {
  classifyLoopMaterialUrl,
  classifyRedirectHop,
} from "./loop-url-fetch-policy.js";

describe("loop-url-fetch-policy", () => {
  it("allows https public hosts and denies localhost / private IPs", () => {
    expect(classifyLoopMaterialUrl("https://example.com/docs").ok).toBe(true);
    expect(classifyLoopMaterialUrl("http://example.com/x").ok).toBe(false);
    expect(classifyLoopMaterialUrl("https://localhost/secret").ok).toBe(false);
    expect(classifyLoopMaterialUrl("https://127.0.0.1/").ok).toBe(false);
    expect(classifyLoopMaterialUrl("https://169.254.169.254/latest").ok).toBe(
      false,
    );
    expect(classifyLoopMaterialUrl("https://10.0.0.8/internal").ok).toBe(false);
    expect(classifyLoopMaterialUrl("https://192.168.1.1/").ok).toBe(false);
  });

  it("denies IPv6 literal loopback / private / link-local / mapped hosts", () => {
    // IPv6 literals arrive from URL.hostname bracketed; the policy must still
    // see them as private. Regression: brackets previously defeated isIP().
    expect(classifyLoopMaterialUrl("https://[::1]/").ok).toBe(false);
    expect(classifyLoopMaterialUrl("https://[::]/").ok).toBe(false);
    expect(classifyLoopMaterialUrl("https://[fe80::1]/").ok).toBe(false);
    expect(classifyLoopMaterialUrl("https://[fc00::1]/").ok).toBe(false);
    expect(classifyLoopMaterialUrl("https://[fd12:3456::1]/").ok).toBe(false);
    // IPv4-mapped IPv6 loopback/private, including the hex-compressed form the
    // host parser produces (::ffff:127.0.0.1 -> ::ffff:7f00:1).
    expect(classifyLoopMaterialUrl("https://[::ffff:127.0.0.1]/").ok).toBe(false);
    expect(classifyLoopMaterialUrl("https://[::ffff:10.0.0.1]/").ok).toBe(false);
  });

  it("still allows public IPv6 literals and hosts", () => {
    expect(classifyLoopMaterialUrl("https://[2606:4700:4700::1111]/").ok).toBe(
      true,
    );
    expect(classifyLoopMaterialUrl("https://example.com/docs").ok).toBe(true);
  });

  it("denies a redirect hop into an IPv6 loopback literal", () => {
    const start = classifyLoopMaterialUrl("https://example.com/start");
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    const denied = classifyRedirectHop(start, "https://[::1]/steal");
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe("redirect_denied");
  });

  it("denies redirect hops into private space", () => {
    const start = classifyLoopMaterialUrl("https://example.com/start");
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    const denied = classifyRedirectHop(start, "https://127.0.0.1/steal");
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe("redirect_denied");
  });
});
